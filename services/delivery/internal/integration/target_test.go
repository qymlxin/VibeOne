package integration

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"
)

func plugin(id, endpoint string) Target {
	return Target{ID: id, URL: endpoint, Secret: strings.Repeat("dev-"+id, 10), Events: []string{"review", "intake"}}
}

func envelope(project string, n int) []byte {
	return []byte(fmt.Sprintf(`{"specversion":"1.0","id":"%[1]s-%[2]d","type":"io.vibeone.review.approve",
		"source":"/vibeone/projects/%[1]s","time":"2026-12-20T00:00:00Z","data":{
		"seq":%[2]d,"project":"%[1]s","type":"review.approve","actor":{"id":"alice","name":"private name"},
		"note":"private note","subject":"%[1]s-99","requirement":"%[1]s-2","url":"https://private.invalid"
	}}`, project, n))
}

func TestTargetPolicy(t *testing.T) {
	for _, url := range []string{"https://example.invalid/notify", "http://127.0.0.1:9900", "http://[::1]:7722/notify", "http://localhost"} {
		if err := ValidateTarget(plugin("org.example", url)); err != nil {
			t.Fatal(err)
		}
	}
	base := plugin("org.example", "https://example.invalid/notify")
	for _, url := range []string{"", "http://example.invalid", "file://etc/passwd", "https://user:secret@example.invalid", "http://localhost.evil", "https://localhost:", "https://localhost:0", "http://localhost:8080/#token", "http://127.0.0.1:1234567"} {
		if err := ValidateTarget(plugin(base.ID, url)); err == nil || strings.Contains(err.Error(), "secret") {
			t.Errorf("accepted or disclosed invalid endpoint")
		}
	}
	for _, field := range []func(*Target){
		func(t *Target) { t.Secret = "short" },
		func(t *Target) { t.Events = nil },
		func(t *Target) { t.Events = []string{"review", "review"} },
		func(t *Target) { t.Events = []string{"*"} },
		func(t *Target) { t.ID = "../test" },
	} {
		invalid := base
		field(&invalid)
		if err := ValidateTarget(invalid); err == nil {
			t.Error("bad policy accepted")
		}
	}
	rotated := base
	rotated.Secret = strings.Repeat("next", 9)
	rotated.Events = []string{"intake", "review"}
	if base.revision() != rotated.revision() {
		t.Fatal("rotation or event ordering changed binding")
	}
	rotated.Events = []string{"intake"}
	if base.revision() == rotated.revision() {
		t.Fatal("changed policy did not change binding")
	}
	if _, err := subscriptions(map[string][]Target{"VO": {base, base}}); err == nil {
		t.Fatal("duplicate plugin")
	}
	for _, n := range []int{0, 65} {
		if err := Run(t.Context(), nil, map[string][]Target{"VO": {base}}, n); err == nil {
			t.Fatal("invalid concurrency")
		}
	}
}

func TestMessageRedaction(t *testing.T) {
	sub := plugin("org.review", "http://localhost")
	event := envelope("VO", 1)
	n, err := message("VO", event, sub)
	if err != nil || n.ID != "VO-1" || n.Source != "/vibeone/projects/VO" || n.Data.Sequence != 1 || n.Data.Actor != "alice" || n.Subject != "VO-99" || n.Data.Requirement != "VO-2" {
		t.Fatal("bad event", err)
	}
	payload, _ := json.Marshal(n)
	if bytes.Contains(payload, []byte("private")) || bytes.Contains(payload, []byte("note")) || bytes.Contains(payload, []byte(sub.URL)) || bytes.Contains(payload, []byte(sub.Secret)) {
		t.Fatal("private fields escaped")
	}
	for _, bad := range [][2]string{{"VO-1", "VO-2"}, {"projects/VO", "projects/OTHER"}, {"1.0", "0.1"}, {`"project":"VO"`, `"project":"OTHER"`}, {`"seq":1`, `"seq":2`}, {"io.vibeone.review", "io.vibeone.task"}} {
		if _, err := message("VO", bytes.ReplaceAll(event, []byte(bad[0]), []byte(bad[1])), sub); err == nil {
			t.Errorf("accepted altered %q", bad[0])
		}
	}
	filtered := bytes.ReplaceAll(event, []byte("review."), []byte("reviewer."))
	if n, err := message("VO", filtered, sub); err != nil || n.ID != "" {
		t.Fatal("partial group match")
	}
	sub.Events = []string{"incident"}
	if n, err := message("VO", bytes.ReplaceAll(event, []byte("review.approve"), []byte("incident.log")), sub); err != nil || n.ID == "" || n.Data.Actor != "" {
		t.Fatal("incident actor escaped")
	}
}

func TestHTTPDelivery(t *testing.T) {
	payload := []byte(`{"id":"VO-1","message":"测试"}`)
	target := plugin("org.review", "")
	mux := http.NewServeMux()
	mux.HandleFunc("POST /ok", func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		ts := r.Header.Get("X-VibeOne-Timestamp")
		unix, err := strconv.ParseInt(ts, 10, 64)
		if !bytes.Equal(body, payload) || err != nil || time.Since(time.Unix(unix, 0)).Abs() > time.Minute || r.Header.Get("Idempotency-Key") != "VO-1" ||
			r.Header.Get("Content-Type") != "application/cloudevents+json" ||
			r.Header.Get("X-VibeOne-Signature") != sign(append([]byte(ts+"."), body...), target.Secret) {
			t.Error("SDK signature mismatch")
		}
		w.WriteHeader(202)
	})
	mux.HandleFunc("/redirect", func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, "/forbidden", 307) })
	mux.HandleFunc("/forbidden", func(http.ResponseWriter, *http.Request) { t.Error("redirect followed") })
	mux.HandleFunc("/unavailable", func(w http.ResponseWriter, _ *http.Request) { http.Error(w, "private response", 503) })
	mux.HandleFunc("/timeout", func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		select {
		case <-r.Context().Done():
		case <-time.After(2 * time.Second):
		}
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()
	client := sender(1)
	defer client.CloseIdleConnections()
	for _, tc := range []struct {
		path   string
		ok     bool
		reason string
	}{
		{"/ok", true, "HTTP 202"}, {"/redirect", false, "HTTP 307"}, {"/unavailable", false, "HTTP 503"}, {"/timeout", false, "timeout"},
	} {
		if tc.path == "/timeout" {
			client.Timeout = 75 * time.Millisecond
		}
		sub := target
		sub.URL = srv.URL + tc.path
		j := job{id: "VO-1", revision: sub.revision(), event: payload}
		ok, reason := deliver(t.Context(), client, sub, j)
		if ok != tc.ok || reason != tc.reason {
			t.Errorf("%s: %t %s", tc.path, ok, reason)
		}
		sub.URL = srv.URL + "/forbidden"
		if ok, reason := deliver(t.Context(), client, sub, j); ok || reason != changed {
			t.Fatal("changed endpoint reached")
		}
	}
}
