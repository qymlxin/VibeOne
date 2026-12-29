package api

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"testing/fstest"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/qymlxin/VibeOne/services/delivery/internal/config"
	"github.com/qymlxin/VibeOne/services/delivery/internal/database"
)

const policyJSON = `{"users":[{"id":"PM","name":"PM","key":"VO_PM"},{"id":"viewer","name":"Viewer","key":"VO_READ"}],"projects":[{"id":"VO","name":"One","members":[{"id":"PM","roles":["admin"]},{"id":"viewer","roles":["viewer"]}],"intakeKey":"VO_IN","subscriptions":[{"id":"summary","key":"VO_OUT","url":"https://example.org/events","events":["comment","intake"]}]},{"id":"ALT","name":"Two","members":[{"id":"viewer","roles":["viewer"]}]}]}`
const origin = "https://team.example"

func credential(k string) string { return strings.Repeat(k, 8) }
func serverPair(t *testing.T) ([2]http.Handler, *pgxpool.Pool) {
	t.Helper()
	dsn := os.Getenv("VIBEONE_TEST_DSN")
	if dsn == "" {
		t.Skip("VIBEONE_TEST_DSN must be an isolated test database")
	}
	ctx := t.Context()
	base, err := pgx.Connect(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	schema := "api_" + strings.ToLower(rand.Text())
	if _, err := base.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, err := base.Exec(context.Background(), "DROP SCHEMA "+schema+" CASCADE")
		if err != nil {
			t.Error(err)
		}
		base.Close(context.Background())
	})
	var nodes [2]http.Handler
	var pool *pgxpool.Pool
	for i := range nodes {
		cfg, err := pgxpool.ParseConfig(dsn)
		if err != nil {
			t.Fatal(err)
		}
		cfg.ConnConfig.RuntimeParams["search_path"] = schema
		cfg.MaxConns = 6
		pool, err = pgxpool.NewWithConfig(ctx, cfg)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(pool.Close)
		if err = database.Migrate(ctx, pool); err != nil {
			t.Fatal(err)
		}
		policy, err := config.Parse([]byte(policyJSON), credential, false)
		if err != nil {
			t.Fatal(err)
		}
		nodes[i], err = New(pool, policy, origin, fstest.MapFS{"index.html": {Data: []byte("React")}}, 64)
		if err != nil {
			t.Fatal(err)
		}
	}
	return nodes, pool
}
func call(h http.Handler, method, path, raw, token, key string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, origin+path, strings.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+credential(token))
	}
	if key != "" {
		req.Header.Set("Idempotency-Key", key)
	}
	res := httptest.NewRecorder()
	h.ServeHTTP(res, req)
	return res
}

const basePath = "/api/projects/VO"

func TestSessionRevocationBetweenNodes(t *testing.T) {
	nodes, _ := serverPair(t)
	if res := call(nodes[0], "POST", "/api/session", "{}", "", ""); res.Code != 403 {
		t.Fatal(res.Code)
	}
	browser := func(i int, method, path, body, rev string, cookie *http.Cookie, code int) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, origin+path, strings.NewReader(body))
		if cookie != nil {
			req.AddCookie(cookie)
		}
		req.Header.Set("X-VibeOne", "web")
		req.Header.Set("Origin", origin)
		req.Header.Set("X-VibeOne-Session", rev)
		req.Header.Set("Content-Type", "application/json")
		res := httptest.NewRecorder()
		nodes[i].ServeHTTP(res, req)
		if res.Code != code {
			t.Fatalf("%s %s %d %s", method, path, res.Code, res.Body)
		}
		return res
	}
	login := browser(0, "POST", "/api/session", fmt.Sprintf(`{"token":%q}`, credential("VO_PM")), "", nil, 200)
	cookie := login.Result().Cookies()[0]
	if !cookie.Secure || !cookie.HttpOnly || cookie.SameSite != http.SameSiteStrictMode {
		t.Fatal("unsafe cookie")
	}
	var session struct{ SessionRevision string }
	if err := json.Unmarshal(login.Body.Bytes(), &session); err != nil || session.SessionRevision == "" {
		t.Fatal("missing revision")
	}
	rev := session.SessionRevision
	browser(1, "GET", basePath+"/workspace", "", "stale", cookie, 401)
	browser(1, "GET", basePath+"/workspace", "", rev, cookie, 200)
	browser(0, "GET", "/api/projects/ALT/workspace", "", rev, cookie, 403)
	browser(1, "DELETE", "/api/session", "", rev, cookie, 200)
	browser(0, "GET", basePath+"/workspace", "", rev, cookie, 401)
}
func TestSharedWritesAndReplays(t *testing.T) {
	nodes, pool := serverPair(t)
	create := `{"type":"requirement.create","items":[],"value":{"title":"企业导出","description":"范围","priority":1,"owner":"PM","criteria":["通过"]}}`
	path := basePath + "/commands"
	if r := call(nodes[0], "POST", path, create, "VO_READ", "create-100"); r.Code != 403 {
		t.Fatal(r.Code)
	}
	var wg sync.WaitGroup
	for i := range 24 {
		wg.Go(func() {
			r := call(nodes[i%2], "POST", path, create, "VO_PM", "create-100")
			if r.Code != 200 || !strings.Contains(r.Body.String(), `"id":"VO-1"`) {
				t.Errorf("replayed: %d %s", r.Code, r.Body)
			}
		})
	}
	wg.Wait()
	check := func(i int, method, url, raw, key string, expect int) {
		t.Helper()
		r := call(nodes[i], method, url, raw, "VO_PM", key)
		if r.Code != expect {
			t.Errorf("%s %d expected %d got %s", url, r.Code, expect, r.Body)
		}
	}
	check(0, "POST", path, create+" ", "create-100", 409)
	confirm := `{"type":"requirement.confirm","version":1,"id":"VO-1"}`
	check(0, "POST", path, confirm, "confirm-10", 200)
	check(1, "POST", path, confirm, "confirm-11", 409)
	check(0, "POST", path, `{"type":"comment.add","text":"example","id":"VO-1"}`, "comment-10", 200)
	check(1, "POST", path, `{"type":"comment.add","text":"example","id":"VO-1"}`, "comment-10", 200)
	for _, url := range []string{"/workspace", "/queue?kind=requirement&q=导出", "/queue?kind=requirement&scope=mine", "/queue?kind=requirement&scope=reviews", "/queue?kind=requirement&scope=releases", "/queue?kind=audit", "/queue?kind=intake", "/requirements/VO-1", "/plugins", "/iterations/backlog"} {
		check(1, "GET", basePath+url, "", "", 200)
	}
	check(0, "GET", basePath+"/queue?kind=requirement&kind=audit", "", "", 400)
	check(0, "GET", basePath+"/requirements/VO-2", "", "", 404)
	check(0, "GET", "/api/projects/ALT/workspace", "", "", 403)
	event := `{"specversion":"1.0","source":"urn:test","type":"io.vibeone.intake.requested","id":"item","data":{"author":"t","text":"业务"}}`
	for i := range 2 {
		r := call(nodes[i], "POST", "/api/hooks/VO/intake", event, "VO_IN", "")
		if r.Code != 200 || !strings.Contains(r.Body.String(), fmt.Sprintf(`"duplicate":%t`, i == 1)) {
			t.Fatal(r.Code, r.Body)
		}
	}
	for table, n := range map[string]int{"vo_intake": 1, "vo_audit": 4, "vo_comments": 1, "vo_requirements": 1, "vo_requests": 3, "vo_outbox": 2} {
		var count int
		if err := pool.QueryRow(t.Context(), "SELECT count(*) FROM "+table).Scan(&count); err != nil || count != n {
			t.Errorf("%s got %d want %d err %v", table, count, n, err)
		}
	}
}
