package host

import (
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestConfigAndInput(t *testing.T) {
	file, _ := configure(t)
	if _, err := load(file); err != nil {
		t.Fatal(err)
	}
	for _, change := range [][2]string{
		{"CHAT_TEST_NODE", "CHAT_TEST_ADMIN"}, {"CHAT_TEST_MEMBER", "UNKNOWN_CHAT_TEST_NAME"},
		{"runnerKey", "runnerkey"}, {"runnerKey", "extra"}, {"VO", "0invalid"}, {"reader", "alice"},
		{"viewer", "root"}, {"CHAT_TEST_NODE", ""}, {"Alice", ""},
	} {
		if err := os.WriteFile(file, []byte(strings.Replace(policyJSON, change[0], change[1], 1)), 0600); err != nil {
			t.Fatal(err)
		}
		if _, err := load(file); err == nil {
			t.Fatal("accepted invalid policy")
		}
	}
	for _, v := range []string{"https://example.org", "http://[::1]:4310", origin} {
		if _, e := originHost(v); e != nil {
			t.Fatal(e)
		}
	}
	for _, v := range []string{"https://example.org/", "https://example.org?query", "https://a@b", "http://example.org", "ftp://example.org", "https://example.org:65537", "https://example.org:0"} {
		if _, e := originHost(v); e == nil {
			t.Fatalf("invalid origin %s accepted", v)
		}
	}
	for _, s := range []string{`{"id":1,"id":2}`, `{"id":1,"\u0069d":2}`, `{"s":"\u0000"}`, `{}{}`, `{"s":null}`, `{"s":"\ud800"}`, `{"s":"\udffe"}`, "{\"s\":\"\xff\"}", strings.Repeat("[", 20) + strings.Repeat("]", 20)} {
		if decode([]byte(s), &fields{}) == nil {
			t.Fatal("accepted malformed JSON")
		}
	}
	if decode([]byte(`{"s":"\ud83d\udce8","x":"\\ud800"}`), &fields{}) != nil {
		t.Fatal("rejected valid Unicode")
	}
}

func TestStaticContainmentAndAuthority(t *testing.T) {
	file, dir := configure(t)
	options, e := load(file)
	if e != nil {
		t.Fatal(e)
	}
	root, e := openWeb(dir)
	if e != nil {
		t.Fatal(e)
	}
	defer root.Close()
	h := &Server{web: root, policy: options, origin: origin, authority: strings.TrimPrefix(origin, "http://"), slots: make(chan struct{}, 4)}
	for _, path := range []string{"assets/apps/catalog.json", "assets/apps/abc.mjs", "assets/v.wasm", "favicon.svg", "assets/secrets.json"} {
		if e = os.WriteFile(filepath.Join(dir, path), []byte("asset"), 0600); e != nil {
			t.Fatal(e)
		}
	}
	if e = os.Symlink(file, filepath.Join(dir, "assets", "bad.js")); e != nil {
		t.Fatal(e)
	}
	if e = os.Symlink(filepath.Join(dir, "assets", "apps"), filepath.Join(dir, "assets", "link")); e != nil {
		t.Fatal(e)
	}
	if e = os.Link(file, filepath.Join(dir, "assets", "hard.js")); e != nil {
		t.Fatal(e)
	}
	if e = os.Symlink(dir, filepath.Join(filepath.Dir(dir), "linked-root")); e != nil {
		t.Fatal(e)
	}
	if _, e = openWeb(filepath.Join(filepath.Dir(dir), "linked-root")); e == nil {
		t.Fatal("accepted symlink web root")
	}
	for _, path := range []string{"/assets/bad.js", "/assets/link/abc.mjs", "/assets/hard.js", "/assets/../index.html", "/assets/%2e%2e/index.html", "/assets/secrets.json", "/policy.json", "/assets/apps/"} {
		if r := request(h, "", path, "", nil); r.status != 400 && r.status != 404 {
			t.Fatalf("unsafe static request %q returned %d", path, r.status)
		}
	}
	for path, mime := range map[string]string{"/": "text/html", "/assets/apps/catalog.json": "application/json", "/assets/apps/abc.mjs": "text/javascript", "/favicon.svg": "image/svg+xml", "/assets/v.wasm": "application/wasm"} {
		req := httptest.NewRequest("GET", origin+path, nil)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		if w.Code != 200 || !strings.HasPrefix(w.Header().Get("Content-Type"), mime) || w.Header().Get("Cache-Control") != "no-store" || w.Header().Get("Access-Control-Allow-Origin") != "" {
			t.Fatalf("bad static response %s status=%d", path, w.Code)
		}
	}
	for _, what := range []string{"host", "origin", "duplicate"} {
		req := httptest.NewRequest("GET", origin+"/v1/me", nil)
		req.Header.Set("Origin", origin)
		switch what {
		case "host":
			req.Host = "wrong"
		case "origin":
			req.Header.Set("Origin", "null")
		case "duplicate":
			req.Header.Add("Origin", origin)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		if w.Code != 403 {
			t.Fatal("untrusted authority")
		}
	}
	request(h, "ADMIN", commands, "", object{}).expect(t, 400)
	request(h, "ADMIN", commands, ID(), strings.Repeat("x", (2<<20)+1)).expect(t, 413)
}

func TestStrictNodePayloads(t *testing.T) {
	a, b, _ := servers(t)
	for _, body := range []object{
		{"type": "agent.create", "name": "bad", "role": "title", "engine": "acp"},
		{"type": "agent.create", "name": strings.Repeat("工", 22), "role": "ops", "engine": "codex"},
		{"type": "agent.create", "name": "x", "role": "ops", "engine": "codex", "token": "x"},
		{"type": "session.create", "title": "empty", "agentIds": []string{}},
	} {
		call(t, a, "ADMIN", commands, body, 400)
	}
	session := create(t, a)
	call(t, a, "MEMBER", commands, object{"type": "turn.send", "id": session, "text": strings.Repeat("文", 10667)}, 400)
	call(t, a, "MEMBER", commands, object{"type": "turn.send", "id": session, "text": "x", "agentId": false}, 400)
	id := enqueue(t, b, session, "steward")
	for _, body := range []object{
		{"instance": "n", "engines": []string{"codex", "codex"}},
		{"instance": "x/../../n", "engines": []string{"codex"}},
		{"instance": "n", "engines": []string{"invalid"}},
	} {
		call(t, b, "NODE", nodePath+"poll", body, 400)
	}
	task := poll(t, a, "n", "codex")
	call(t, b, "NODE", nodePath+"heartbeat", object{"id": id, "lease": strings.Repeat("0", 64)}, 409)
	for _, change := range []object{
		{"answer": strings.Repeat("a", (128<<10)+1)}, {"steps": []object{{"kind": "shell", "text": "raw"}}},
		{"steps": []object{{"kind": "tool", "text": "x", "extra": "unsafe"}}}, {"steps": make([]object, 81)},
		{"usage": object{"input": 1, "output": -1}}, {"usage": object{"input": 1}}, {"context": "bad\n"},
		{"error": "arbitrary payload"}, {"status": "queued"}, {"unknown": "extra"},
	} {
		f := object{"id": id, "lease": task["lease"], "answer": "", "steps": []object{}, "status": "succeeded"}
		for k, v := range change {
			f[k] = v
		}
		call(t, b, "NODE", nodePath+"finish", f, 400)
	}
	finish(t, b, task, "succeeded")
}
