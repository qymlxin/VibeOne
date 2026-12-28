package host

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

const policyJSON = `{
 "users":[{"id":"alice","name":"Alice","key":"CHAT_TEST_ADMIN"},{"id":"bob","name":"Bob","key":"CHAT_TEST_MEMBER"},
 {"id":"reader","name":"Reader","key":"CHAT_TEST_VIEWER"},{"id":"other","name":"Other","key":"CHAT_TEST_OTHER"}],
 "projects":[{"id":"VO","name":"Demo","runnerKey":"CHAT_TEST_NODE","members":[{"id":"alice","role":"admin"},
 {"id":"bob","role":"member"},{"id":"reader","role":"viewer"}]},
 {"id":"XX","name":"Other","members":[{"id":"other","role":"admin"},{"id":"bob","role":"member"}]}]}`
const origin = "http://127.0.0.1:4320"
const base = "/v1/projects/VO/"
const commands = base + "commands"
const nodePath = "/v1/nodes/VO/"

func configure(t *testing.T) (string, string) {
	t.Helper()
	dir := t.TempDir()
	configFile := filepath.Join(dir, "policy.json")
	if err := os.WriteFile(configFile, []byte(policyJSON), 0600); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"ADMIN", "MEMBER", "VIEWER", "OTHER", "NODE"} {
		t.Setenv("CHAT_TEST_"+name, rand.Text()+rand.Text())
	}
	web := filepath.Join(dir, "web")
	if err := os.MkdirAll(filepath.Join(web, "assets", "apps"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(web, "index.html"), []byte("ok"), 0600); err != nil {
		t.Fatal(err)
	}
	return configFile, web
}

func ID() string {
	var b [16]byte
	rand.Read(b[:])
	b[6] = (b[6] & 15) | 64
	b[8] = (b[8] & 63) | 128
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:])
}

func jsonText(v any) string {
	if v == nil {
		return ""
	}
	if s, ok := v.(string); ok {
		return s
	}
	b, e := json.Marshal(v)
	if e != nil {
		panic(e)
	}
	return string(b)
}

type response struct {
	status int
	body   string
}

func request(h http.Handler, who, path, key string, body any) response {
	method := "GET"
	if body != nil {
		method = "POST"
	}
	req := httptest.NewRequest(method, origin+path, strings.NewReader(jsonText(body)))
	if who != "" {
		req.Header.Set("Authorization", "Bearer "+os.Getenv("CHAT_TEST_"+who))
	}
	if key != "" {
		req.Header.Set("Idempotency-Key", key)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", origin)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	return response{w.Code, w.Body.String()}
}

func (r response) expect(t *testing.T, status int) object {
	t.Helper()
	if r.status != status {
		t.Fatalf("HTTP status %d, expected %d", r.status, status)
	}
	var out object
	if e := json.Unmarshal([]byte(r.body), &out); e != nil {
		t.Fatal(e)
	}
	if status != 200 && (len(out) != 2 || out["code"] == nil || out["message"] == nil) {
		t.Fatal("wrong error envelope")
	}
	return out
}

func call(t *testing.T, h http.Handler, who, path string, body any, status int) object {
	t.Helper()
	key := ""
	if strings.HasSuffix(path, "/commands") {
		key = ID()
	}
	return request(h, who, path, key, body).expect(t, status)
}

func command(t *testing.T, h http.Handler, body object) string {
	t.Helper()
	return call(t, h, "ADMIN", commands, body, 200)["id"].(string)
}

func create(t *testing.T, h http.Handler, agents ...string) string {
	t.Helper()
	if len(agents) == 0 {
		agents = []string{"steward"}
	}
	return command(t, h, object{"type": "session.create", "title": "Topic", "agentIds": agents})
}

func enqueue(t *testing.T, h http.Handler, id, agent string) string {
	t.Helper()
	return command(t, h, object{"type": "turn.send", "id": id, "text": "Hello", "agentId": agent})
}

func poll(t *testing.T, h http.Handler, instance string, engines ...string) object {
	t.Helper()
	return call(t, h, "NODE", nodePath+"poll", object{"instance": instance, "engines": engines}, 200)
}

func finish(t *testing.T, h http.Handler, job object, status string) object {
	t.Helper()
	return call(t, h, "NODE", nodePath+"finish", object{"id": job["id"], "lease": job["lease"], "status": status, "steps": []object{}, "answer": "Done"}, 200)
}

func isolated(t *testing.T) string {
	t.Helper()
	dsn := os.Getenv("CHAT_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("set CHAT_TEST_DATABASE_URL to a disposable PostgreSQL database")
	}
	admin, err := pgx.Connect(t.Context(), dsn)
	if err != nil {
		t.Fatal("cannot open test database")
	}
	schema := "chat_test_" + strings.ReplaceAll(ID(), "-", "")
	if _, err = admin.Exec(t.Context(), "CREATE SCHEMA "+schema); err != nil {
		t.Fatal("cannot create isolated schema")
	}
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if _, err := admin.Exec(ctx, "DROP SCHEMA "+schema+" CASCADE"); err != nil {
			t.Error("schema cleanup failed")
		}
		_ = admin.Close(ctx)
	})
	if strings.HasPrefix(dsn, "postgres://") || strings.HasPrefix(dsn, "postgresql://") {
		u, e := url.Parse(dsn)
		if e != nil {
			t.Fatal("invalid database URL")
		}
		q := u.Query()
		q.Set("search_path", schema)
		u.RawQuery = q.Encode()
		return u.String()
	}
	return dsn + " search_path=" + schema
}

func servers(t *testing.T) (*Server, *Server, func() *Server) {
	t.Helper()
	dsn := isolated(t)
	file, web := configure(t)
	boot := func() (*Server, error) { return Open(t.Context(), dsn, file, web, origin) }
	var first, second *Server
	var e1, e2 error
	var wg sync.WaitGroup
	wg.Go(func() { first, e1 = boot() })
	wg.Go(func() { second, e2 = boot() })
	wg.Wait()
	if e1 != nil || e2 != nil {
		t.Fatalf("concurrent startup failed (%T / %T)", e1, e2)
	}
	t.Cleanup(first.Close)
	t.Cleanup(second.Close)
	return first, second, func() *Server {
		h, e := boot()
		if e != nil {
			t.Fatal(e)
		}
		t.Cleanup(h.Close)
		return h
	}
}

func TestPermissionsAndReceipts(t *testing.T) {
	a, b, _ := servers(t)
	me := call(t, a, "MEMBER", "/v1/me", nil, 200)
	if me["host"] != "server" || len(me["projects"].([]any)) != 2 {
		t.Fatal("bad membership")
	}
	call(t, b, "OTHER", base+"space", nil, 403)
	call(t, b, "NODE", "/v1/me", nil, 401)
	call(t, b, "NODE", "/v1/nodes/XX/poll", object{}, 401)
	call(t, a, "ADMIN", nodePath+"poll", object{}, 401)
	call(t, a, "VIEWER", commands, object{"type": "session.create"}, 403)
	call(t, a, "MEMBER", commands, object{"type": "agent.create"}, 403)
	call(t, a, "MEMBER", commands, object{"type": "team.create", "title": "A", "members": []object{{"name": "X", "engine": "claude", "role": "x"}, {"name": "Y", "engine": "codex", "role": "y"}}}, 403)
	call(t, a, "ADMIN", commands, object{"type": "agent.remove", "id": "steward"}, 409)
	agent := object{"type": "agent.create", "name": "Developer", "role": "Engineer", "engine": "claude"}
	developer := command(t, a, agent)
	call(t, b, "ADMIN", commands, agent, 409)
	edit := object{"id": developer, "type": "agent.edit", "name": "Updated", "role": "Review"}
	command(t, b, edit)
	command(t, a, object{"type": "agent.remove", "id": developer})
	first := call(t, b, "VIEWER", base+"space", nil, 200)
	agents := first["agents"].([]any)
	if len(agents) != 1 || agents[0].(object)["fixed"] != true || jsonText(first["engines"]) != "[]" || jsonText(first["sessions"]) != "[]" {
		t.Fatal("initial projections wrong")
	}
	key := ID()
	body := object{"type": "session.create", "title": "Topic", "agentIds": []string{"steward"}}
	id := request(a, "MEMBER", commands, key, body).expect(t, 200)["id"]
	if request(b, "MEMBER", commands, key, body).expect(t, 200)["id"] != id {
		t.Fatal("lost command receipt")
	}
	request(b, "MEMBER", commands, key, jsonText(body)+" ").expect(t, 409)
	if request(a, "ADMIN", commands, key, body).expect(t, 200)["id"] == id {
		t.Fatal("receipt leaked between actors")
	}
	if request(b, "MEMBER", "/v1/projects/XX/commands", key, body).expect(t, 200)["id"] == id {
		t.Fatal("receipt leaked between projects")
	}
	call(t, b, "MEMBER", "/v1/projects/XX/sessions/"+id.(string), nil, 404)
	call(t, a, "ADMIN", commands, object{"type": "session.create", "title": "z", "agentIds": []string{"steward", "steward"}}, 400)
	command(t, a, object{"type": "session.rename", "id": id, "title": "Updated"})
	for _, kind := range []string{"session.pin", "session.pause", "session.archive"} {
		command(t, b, object{"type": kind, "id": id, "value": true})
	}
	call(t, b, "MEMBER", commands, object{"type": "turn.send", "id": id, "text": "stop"}, 409)
	item := call(t, a, "VIEWER", base+"sessions/"+id.(string), nil, 200)["session"].(object)
	if item["title"] != "Updated" || item["paused"] != true || item["pinned"] != true || item["archived"] != true {
		t.Fatal("session projections wrong")
	}
}

func TestAPIOnlyAndRemovedRunner(t *testing.T) {
	dsn := isolated(t)
	file, _ := configure(t)
	start := func() *Server {
		h, err := Open(t.Context(), dsn, file, "", origin)
		if err != nil {
			t.Fatal(err)
		}
		return h
	}
	h := start()
	call(t, h, "", "/healthz", nil, 200)
	call(t, h, "", "/", nil, 404)
	call(t, h, "", "/assets/apps/catalog.json", nil, 404)
	poll(t, h, "lab", "codex")
	if got := call(t, h, "VIEWER", base+"space", nil, 200)["engines"].([]any); len(got) != 1 {
		t.Fatal("missing active engine")
	}
	h.Close()
	if err := os.WriteFile(file, []byte(strings.Replace(policyJSON, `"runnerKey":"CHAT_TEST_NODE",`, "", 1)), 0600); err != nil {
		t.Fatal(err)
	}
	h = start()
	defer h.Close()
	if got := call(t, h, "VIEWER", base+"space", nil, 200)["engines"].([]any); len(got) != 0 {
		t.Fatal("removed runner still advertised")
	}
	call(t, h, "NODE", nodePath+"poll", object{"instance": "lab", "engines": []string{"codex"}}, 401)
}
