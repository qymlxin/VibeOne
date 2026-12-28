package host

import (
	"math/big"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

const insightsPath = base + "resources/insights/current"

func TestInsightsAnonymousProjectView(t *testing.T) {
	a, b, _ := servers(t)
	const other = "/v1/projects/XX/resources/insights/current"
	empty := call(t, b, "VIEWER", insightsPath, nil, 200)
	if empty["schemaVersion"] != float64(1) || empty["members"] != float64(3) || empty["agents"] != float64(1) ||
		len(empty["days"].([]any)) != 30 || jsonText(empty["node"]) != `{"engines":[],"online":false}` {
		t.Fatal("invalid empty view")
	}
	call(t, a, "OTHER", insightsPath, nil, 403)
	call(t, a, "NODE", insightsPath, nil, 401)
	req := httptest.NewRequest(http.MethodGet, origin+insightsPath, nil)
	req.Header.Set("Authorization", "Device test")
	w := httptest.NewRecorder()
	a.ServeHTTP(w, req)
	if w.Code != http.StatusUnauthorized {
		t.Fatal("device access to diagnostics")
	}
	call(t, a, "MEMBER", insightsPath+"?days=7", nil, 400)
	call(t, a, "MEMBER", strings.ReplaceAll(insightsPath, "current", "other"), nil, 404)
	agent := command(t, a, object{"type": "agent.create", "engine": "claude", "name": "Secret agent", "role": "Secret role"})
	sid := create(t, a, agent)
	enqueue(t, a, sid, agent)
	job := poll(t, b, "node-marker", "claude", "codex")
	snapshot := func() object { return call(t, a, "MEMBER", insightsPath, nil, 200) }
	if snapshot()["total"].(map[string]any)["running"] != float64(1) {
		t.Fatal("running was lost")
	}
	call(t, a, "NODE", nodePath+"finish", object{"id": job["id"], "lease": job["lease"], "status": "failed", "answer": "private answer",
		"steps": []object{}, "usage": object{"input": 0, "output": 0}, "error": "context_error"}, 200)
	enqueue(t, b, sid, agent)
	if snapshot()["total"].(map[string]any)["queued"] != float64(1) {
		t.Fatal("queued was lost")
	}
	command(t, a, object{"type": "session.clear", "id": sid, "turnCount": 2})
	command(t, a, object{"type": "session.archive", "id": sid, "value": true})
	view := call(t, b, "VIEWER", insightsPath, nil, 200)
	if view["sessions"] != float64(1) || view["archived"] != float64(1) || view["agents"] != float64(2) ||
		jsonText(view["node"]) != `{"engines":["codex","claude"],"online":true}` {
		t.Fatal("wrong metadata or stale replica")
	}
	expected := object{"turns": 2, "queued": 0, "running": 0, "cancelling": 0, "cancelled": 1, "succeeded": 0,
		"failed": 1, "interrupted": 0, "contextErrors": 1, "reported": 1, "input": "0", "output": "0"}
	engines := view["engines"].(map[string]any)
	if jsonText(view["total"]) != jsonText(expected) || jsonText(engines["claude"]) != jsonText(expected) ||
		jsonText(engines["codex"]) != jsonText(empty["total"]) {
		t.Fatal("unexpected counters")
	}
	for _, secret := range []string{agent, sid, "Secret agent", "Secret role", "node-marker", "context_error", "Hello", "private answer", "Topic", job["lease"].(string)} {
		if strings.Contains(jsonText(view), secret) {
			t.Fatal("non-aggregate data in response")
		}
	}
	if jsonText(call(t, b, "MEMBER", other, nil, 200)["total"]) != jsonText(empty["total"]) {
		t.Fatal("cross-project leakage")
	}
	if _, err := a.db.Exec(t.Context(), "UPDATE chat_projects SET seen_at=statement_timestamp()-interval '46 seconds' WHERE project='VO'"); err != nil {
		t.Fatal(err)
	}
	if jsonText(snapshot()["node"]) != jsonText(empty["node"]) {
		t.Fatal("stale engines disclosed")
	}
}

func TestInsightsUsesUTCCalendarDays(t *testing.T) {
	a, b, _ := servers(t)
	seedLookup(t, a, 5, "ordinary")
	_, err := a.db.Exec(t.Context(), `UPDATE chat_turns SET created=(floor(extract(epoch FROM statement_timestamp())/86400)::bigint
 -(ARRAY[0,6,7,29,30])[seq])*86400000 WHERE project='VO'`)
	if err != nil {
		t.Fatal(err)
	}
	view := call(t, b, "MEMBER", insightsPath, nil, 200)
	for part, want := range map[string]int{"total": 5, "last7": 2, "last30": 4} {
		if view[part].(map[string]any)["turns"] != float64(want) {
			t.Fatalf("wrong window %s", part)
		}
	}
	days := view["days"].([]any)
	first := days[0].(map[string]any)
	last := days[29].(map[string]any)
	date, err := time.Parse(time.DateOnly, last["date"].(string))
	if err != nil || first["date"] != date.AddDate(0, 0, -29).Format(time.DateOnly) || first["turns"] != float64(1) || last["turns"] != float64(1) {
		t.Fatal("incorrect day series")
	}
}

func TestInsightsExactLargeCountersDoNotLockWriters(t *testing.T) {
	a, b, _ := servers(t)
	seedLookup(t, a, 25000, "ordinary answer")
	if _, err := a.db.Exec(t.Context(), `UPDATE chat_turns SET usage='{"input":9007199254740991,"output":3}'::jsonb WHERE project='VO'`); err != nil {
		t.Fatal(err)
	}
	tx, err := a.db.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(t.Context())
	if _, err = tx.Exec(t.Context(), `UPDATE chat_projects SET instance='uncommitted' WHERE project='VO';
   UPDATE chat_turns SET usage=NULL WHERE project='VO' AND seq=1`); err != nil {
		t.Fatal(err)
	}
	view := call(t, b, "MEMBER", insightsPath, nil, 200)
	total := view["total"].(map[string]any)
	want := new(big.Int).Mul(big.NewInt(9_007_199_254_740_991), big.NewInt(25_000)).String()
	if total["turns"] != float64(25_000) || total["reported"] != float64(25_000) || total["input"] != want || total["output"] != "75000" {
		t.Fatal("lost exact usage or read uncommitted report")
	}
	if len(jsonText(view)) > 16*1024 {
		t.Fatal("unbounded response")
	}
}

func TestInsightsLiveEngineNamesAreRestricted(t *testing.T) {
	a, b, _ := servers(t)
	if _, err := a.db.Exec(t.Context(), `UPDATE chat_projects SET seen_at=statement_timestamp(),
 engines=ARRAY['unrecognized node details','codex'] WHERE project='VO'`); err != nil {
		t.Fatal(err)
	}
	node := call(t, b, "MEMBER", insightsPath, nil, 200)["node"].(map[string]any)
	engines := node["engines"].([]any)
	if len(engines) != 1 || engines[0] != "codex" {
		t.Fatal("untrusted capability in anonymous view")
	}
}

// Optional authenticated load check against a disposable PostgreSQL database.
func TestInsightsLoad(t *testing.T) {
	if os.Getenv("CHAT_TEST_HISTORY_LOAD") != "1" {
		t.Skip("set CHAT_TEST_HISTORY_LOAD=1 for synthetic project measurements")
	}
	a, b, _ := servers(t)
	seedLookup(t, a, 25000, "ordinary answer")
	if _, err := a.db.Exec(t.Context(), `UPDATE chat_turns SET usage='{"input":1599,"output":671}'::jsonb;
 ANALYZE chat_turns; ANALYZE chat_sessions;ANALYZE chat_agents`); err != nil {
		t.Fatal(err)
	}
	for _, both := range []bool{false, true} {
		const readers = 48
		var wg sync.WaitGroup
		start := make(chan struct{})
		durations := make([]time.Duration, readers)
		for n := 0; n < readers; n++ {
			wg.Go(func() {
				<-start
				server := a
				if both && n%2 != 0 {
					server = b
				}
				t0 := time.Now()
				rs := request(server, "MEMBER", insightsPath, "", nil)
				durations[n] = time.Since(t0)
				if rs.status != 200 || len(rs.body) > 16*1024 {
					t.Error("unexpected insight response")
				}
			})
		}
		close(start)
		// Interleave ordinary project requests while history reads are queued.
		var quick []time.Duration
		for i := 0; i < 10; i++ {
			begin := time.Now()
			if request(a, "MEMBER", base+"space", "", nil).status != 200 {
				t.Fatal("space failed")
			}
			quick = append(quick, time.Since(begin))
		}
		wg.Wait()
		slices.Sort(durations)
		t.Logf("both=%v 48 readers 25k reports p50=%v p95=%v max=%v 10 interleaved space max=%v", both, durations[23], durations[45], durations[47], slices.Max(quick))
	}
}
