package host

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

const lookupPath = base + "lookup"

func seedLookup(t *testing.T, h *Server, count int, answer string) string {
	t.Helper()
	id := create(t, h)
	_, err := h.db.Exec(t.Context(), `INSERT INTO chat_turns(project,session,seq,agent,author,prompt,status,created,updated,answer,steps)
	SELECT 'VO',$1,n,'steward','alice','OK','succeeded',1,1,$3,'[{"kind":"tool","text":"private marker"}]'::jsonb
	FROM generate_series(1,$2::int) AS n ORDER BY n`, id, count, answer)
	if err != nil {
		t.Fatal(err)
	}
	_, err = h.db.Exec(t.Context(), "UPDATE chat_sessions SET turns=$1 WHERE project='VO' AND id=$2", count, id)
	if err != nil {
		t.Fatal(err)
	}
	return id
}

func TestLookupHistoryAcrossReplicas(t *testing.T) {
	a, b, _ := servers(t)
	id := seedLookup(t, a, 25000, "ordinary answer")
	value := strings.Repeat("问", 150) + "中_%MiXeD" + strings.Repeat("答", 160)
	if _, err := a.db.Exec(t.Context(), "UPDATE chat_turns SET answer=$1 WHERE project='VO' AND seq=1", value); err != nil {
		t.Fatal(err)
	}
	// An uncommitted write stays invisible to searches on either Host.
	tx, err := a.db.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(t.Context())
	if _, err = tx.Exec(t.Context(), "UPDATE chat_turns SET answer='uncommitted' WHERE project='VO' AND seq=1"); err != nil {
		t.Fatal(err)
	}
	in := object{"query": " 中_%mixed "}
	visited := 0
	for n := 0; n < 7; n++ {
		page := call(t, []*Server{a, b}[n%2], "VIEWER", lookupPath, in, 200)
		count := int(page["scanned"].(float64))
		if count < 1 || count > 4096 {
			t.Fatal("invalid window size")
		}
		visited += count
		hits := page["items"].([]any)
		if n != 6 {
			if len(hits) != 0 || !uuid.MatchString(page["before"].(string)) {
				t.Fatal("missing empty window cursor")
			}
			in["before"] = page["before"]
			continue
		}
		if len(hits) != 1 || page["before"] != nil {
			t.Fatal("missing final result")
		}
		hit := hits[0].(map[string]any)
		want := "…" + strings.Repeat("问", 40) + "中_%MiXeD" + strings.Repeat("答", 40) + "…"
		if len(hit) != 6 || hit["sessionId"] != id || hit["seq"] != float64(1) || hit["source"] != "answer" || hit["snippet"] != want {
			t.Fatal("unexpected lookup projection")
		}
	}
	if visited != 25000 {
		t.Fatal("scanner skipped history")
	}
	first := call(t, a, "MEMBER", lookupPath, object{"query": "ok"}, 200)
	hits := first["items"].([]any)
	if len(hits) != 20 || first["scanned"] != float64(20) || hits[19].(map[string]any)["seq"] != float64(24981) {
		t.Fatal("missing match limit")
	}
	enqueue(t, a, id, "steward")
	next := object{"query": "OK", "before": first["before"]}
	second := call(t, b, "MEMBER", lookupPath, next, 200)
	if second["items"].([]any)[0].(map[string]any)["seq"] != float64(24980) {
		t.Fatal("cursor moved after insertion")
	}
	call(t, b, "MEMBER", "/v1/projects/XX/lookup", next, 404)
}

func TestLookupTextBudgetAndArchives(t *testing.T) {
	a, b, _ := servers(t)
	id := seedLookup(t, a, 12, strings.Repeat("界", 43690))
	first := call(t, a, "VIEWER", lookupPath, object{"query": "界"}, 200)
	if first["scanned"] != float64(8) || first["items"].([]any)[0].(map[string]any)["snippet"] != strings.Repeat("界", 41)+"…" {
		t.Fatal("unexpected text budget")
	}
	second := call(t, b, "VIEWER", lookupPath, object{"query": "界", "before": first["before"]}, 200)
	if second["scanned"] != float64(4) || second["before"] != nil {
		t.Fatal("wrong end of long text window")
	}
	hidden := call(t, a, "MEMBER", lookupPath, object{"query": "private marker"}, 200)
	if len(hidden["items"].([]any)) != 0 {
		t.Fatal("tool event became searchable")
	}
	command(t, a, object{"type": "session.archive", "id": id, "value": true})
	archived := call(t, b, "VIEWER", lookupPath, object{"query": "OK"}, 200)
	if len(archived["items"].([]any)) != 0 {
		t.Fatal("archived conversation leaked")
	}
}

func TestLookupOnlyAcceptsPrimaryProjectMembersAndBoundedJSON(t *testing.T) {
	h, _, _ := servers(t)
	input := object{"query": "keyword"}
	for _, withOrigin := range []bool{true, false} {
		req := httptest.NewRequest(http.MethodPost, origin+lookupPath, strings.NewReader(jsonText(input)))
		req.Header.Set("Content-Type", "application/json")
		status := 403
		if withOrigin {
			status = 401
			req.Header.Set("Origin", origin)
			req.Header.Set("Authorization", "Device test")
		} else {
			req.Header.Set("Authorization", "Bearer "+os.Getenv("CHAT_TEST_ADMIN"))
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		if w.Code != status {
			t.Fatal("bad lookup authorization")
		}
	}
	call(t, h, "OTHER", lookupPath, input, 403)
	call(t, h, "NODE", lookupPath, input, 401)
	call(t, h, "ADMIN", lookupPath+"?q", input, 400)
	request(h, "ADMIN", lookupPath, ID(), input).expect(t, 400)
	for _, body := range []any{
		object{}, object{"query": " "}, object{"query": "line\nbreak"}, object{"query": strings.Repeat("界", 81)},
		object{"query": "ok", "before": "1234"}, object{"query": "ok", "project": "XX"}, `{"query":"one","query":"two"}`,
	} {
		call(t, h, "ADMIN", lookupPath, body, 400)
	}
	call(t, h, "ADMIN", lookupPath, object{"query": strings.Repeat("a", 1025)}, 413)
}

func TestLookupBudgetSpansBatches(t *testing.T) {
	h, _, _ := servers(t)
	seedLookup(t, h, 80, strings.Repeat("a", 16382))
	first := call(t, h, "VIEWER", lookupPath, object{"query": "absent"}, 200)
	if first["scanned"] != float64(64) || !uuid.MatchString(first["before"].(string)) {
		t.Fatal("byte budget reset between batches")
	}
	second := call(t, h, "VIEWER", lookupPath, object{"query": "absent", "before": first["before"]}, 200)
	if second["scanned"] != float64(16) || second["before"] != nil {
		t.Fatal("long rows skipped across batches")
	}
}

// Keep wall-clock numbers out of the test contract. This opt-in probe times
// authenticated in-process requests with an actual disposable PostgreSQL.
func TestLookupLoad(t *testing.T) {
	if os.Getenv("CHAT_TEST_HISTORY_LOAD") != "1" {
		t.Skip("set CHAT_TEST_HISTORY_LOAD=1 for synthetic history measurements")
	}
	a, b, _ := servers(t)
	seedLookup(t, a, 25000, strings.Repeat("普通消息思考", 8)+" ordinary answer")
	if _, err := a.db.Exec(t.Context(), "ANALYZE chat_turns; ANALYZE chat_sessions"); err != nil {
		t.Fatal(err)
	}
	const readers = 48
	for _, scenario := range []struct {
		query   string
		windows int
		both    bool
	}{{"absent", 1, false}, {"OK", 1, false}, {"absent", 7, false}, {"absent", 1, true}} {
		durations := make([]time.Duration, readers)
		var group sync.WaitGroup
		start := make(chan struct{})
		for n := 0; n < readers; n++ {
			group.Go(func() {
				<-start
				server := a
				if scenario.both && n%2 == 1 {
					server = b
				}
				body := object{"query": scenario.query}
				begin := time.Now()
				for j := 0; j < scenario.windows; j++ {
					rs := request(server, "MEMBER", lookupPath, "", body)
					var page struct {
						Before string `json:"before"`
					}
					if rs.status != 200 || json.Unmarshal([]byte(rs.body), &page) != nil {
						t.Errorf("invalid search response HTTP %d", rs.status)
						return
					}
					if j+1 < scenario.windows {
						if !uuid.MatchString(page.Before) {
							t.Error("missing cursor")
							return
						}
						body["before"] = page.Before
					}
				}
				durations[n] = time.Since(begin)
			})
		}
		close(start)
		group.Wait()
		slices.Sort(durations)
		t.Logf("48 clients, term %s, %d windows, two Hosts %t. P50 %v, P95 %v, max %v", scenario.query, scenario.windows, scenario.both, durations[23], durations[45], durations[47])
	}
}
