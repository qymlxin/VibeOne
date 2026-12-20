package integration

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func queue(t *testing.T, db *pgxpool.Pool, project string, n int, targets ...Target) {
	t.Helper()
	ctx := t.Context()
	if err := pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		for _, sub := range targets {
			if err := Enqueue(ctx, tx, project, envelope(project, n), sub); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
}
func getRoutes(t *testing.T, targets map[string][]Target) routes {
	t.Helper()
	r, err := subscriptions(targets)
	if err != nil {
		t.Fatal(err)
	}
	return r
}
func take(t *testing.T, db *pgxpool.Pool, r routes) job {
	t.Helper()
	j, err := claim(t.Context(), db, r)
	if err != nil {
		t.Fatal(err)
	}
	return j
}
func due(t *testing.T, db *pgxpool.Pool) {
	t.Helper()
	if _, err := db.Exec(t.Context(), `UPDATE vo_outbox SET next_at=now()-interval '1 second'`); err != nil {
		t.Fatal(err)
	}
}
func count(t *testing.T, db *pgxpool.Pool, state string) int {
	t.Helper()
	var n int
	if err := db.QueryRow(t.Context(), `SELECT count(*) FROM vo_outbox WHERE status=$1`, state).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestTransactionalEnqueue(t *testing.T) {
	db := isolated(t)
	ctx := t.Context()
	a := plugin("app.a", "http://localhost")
	b := plugin("app.b", "http://localhost")
	r := getRoutes(t, map[string][]Target{"VO": {a}, "OTHER": {b}})
	undo := errors.New("rollback")
	err := pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		if err := Enqueue(ctx, tx, "VO", envelope("VO", 1), a); err != nil {
			return err
		}
		if _, err := claim(ctx, db, r); !errors.Is(err, pgx.ErrNoRows) {
			return errors.New("uncommitted event visible")
		}
		return undo
	})
	if err != undo || count(t, db, "queued") != 0 {
		t.Fatal("unexpected rollback result", err)
	}
	filtered := plugin("app.c", "http://localhost")
	filtered.Events = []string{"intake"}
	queue(t, db, "VO", 1, a, b, a, filtered)
	queue(t, db, "OTHER", 2, a, b)
	if count(t, db, "queued") != 4 {
		t.Fatal("subscription filtering or duplicate failure")
	}
	j1, j2 := take(t, db, r), take(t, db, r)
	if j1.project != "VO" || j1.plugin != a.ID || j2.project != "OTHER" || j2.plugin != b.ID {
		t.Fatal("crossed project/plugin policy")
	}
	if _, err := claim(ctx, db, r); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatal("claimed another worker's route", err)
	}
	a.URL = "http://127.0.0.1"
	err = pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error { return Enqueue(ctx, tx, "VO", envelope("VO", 1), a) })
	if err == nil {
		t.Fatal("changed destination reused event ID")
	}
	if err := finish(ctx, db, j1, false, changed); err != nil || count(t, db, "failed") != 1 {
		t.Fatal("configuration change was retried", err)
	}
}

func TestLeaseRecoveryAndFencing(t *testing.T) {
	db := isolated(t)
	ctx := t.Context()
	sub := plugin("org.example", "http://localhost")
	r := getRoutes(t, map[string][]Target{"VO": {sub}})
	queue(t, db, "VO", 1, sub)
	stale := take(t, db, r)
	due(t, db)
	if err := finish(ctx, db, stale, true, "HTTP 204"); err != nil || count(t, db, "sending") != 1 {
		t.Fatal("expired worker overwrote state", err)
	}
	live := take(t, db, r)
	if live.attempt != 2 || stale.lease == live.lease || stale.id != live.id || string(stale.event) != string(live.event) {
		t.Fatal("invalid recovery")
	}
	if err := finish(ctx, db, stale, true, "HTTP 204"); err != nil || count(t, db, "sending") != 1 {
		t.Fatal("stale token accepted", err)
	}
	if err := finish(ctx, db, live, true, "HTTP 204"); err != nil || count(t, db, "delivered") != 1 {
		t.Fatal("valid acknowledgement failed", err)
	}
	queue(t, db, "VO", 1, sub)
	if count(t, db, "delivered") != 1 || count(t, db, "queued") != 0 {
		t.Fatal("duplicate reopened job")
	}
	queue(t, db, "VO", 2, sub)
	for attempt := 1; attempt <= 5; attempt++ {
		if j := take(t, db, r); j.attempt != attempt || j.lease == "" {
			t.Fatal("unexpected attempt")
		}
		due(t, db)
	}
	if j := take(t, db, r); j.lease != "" || count(t, db, "failed") != 1 {
		t.Fatal("expired final lease retried")
	}
}

func TestRetryBudget(t *testing.T) {
	db := isolated(t)
	ctx := t.Context()
	sub := plugin("org.example", "http://localhost")
	r := getRoutes(t, map[string][]Target{"VO": {sub}})
	queue(t, db, "VO", 1, sub)
	for i, want := range []int{10, 60, 300, 1800, 0} {
		j := take(t, db, r)
		if j.attempt != i+1 {
			t.Fatal("wrong attempt counter")
		}
		if err := finish(ctx, db, j, false, "HTTP 503"); err != nil {
			t.Fatal(err)
		}
		var delay int
		if err := db.QueryRow(ctx, `SELECT extract(epoch FROM next_at-updated_at)::int FROM vo_outbox`).Scan(&delay); err != nil || delay != want {
			t.Fatal("wrong retry delay", delay, err)
		}
		if _, err := claim(ctx, db, r); !errors.Is(err, pgx.ErrNoRows) {
			t.Fatal("early retry", err)
		}
		due(t, db)
	}
	if count(t, db, "failed") != 1 {
		t.Fatal("budget exhausted without failure state")
	}
}

func TestReplicas(t *testing.T) {
	db := isolated(t)
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	const workers, limit, events = 2, 2, 20
	seen := map[string]int{}
	var mu sync.Mutex
	ready := make(chan struct{})
	var active, peak int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		payload, _ := io.ReadAll(r.Body)
		var n notification
		id := r.Header.Get("Idempotency-Key")
		if json.Unmarshal(payload, &n) != nil || id != n.ID || n.Source != "/vibeone/projects/VO" {
			t.Error("mismatched delivery")
		}
		mu.Lock()
		active++
		seen[r.URL.Path+"/"+id]++
		peak = max(peak, active)
		if peak == workers*limit {
			select {
			case <-ready:
			default:
				close(ready)
			}
		}
		mu.Unlock()
		select {
		case <-ctx.Done():
		case <-ready:
		}
		mu.Lock()
		active--
		mu.Unlock()
		w.WriteHeader(http.StatusAccepted)
	}))
	defer srv.Close()
	a, b := plugin("a", srv.URL+"/a"), plugin("b", srv.URL+"/b")
	for n := 1; n <= events; n++ {
		queue(t, db, "VO", n, a, b)
	}
	errs := make(chan error, workers)
	for range workers {
		go func() { errs <- Run(ctx, db, map[string][]Target{"VO": {a, b}}, limit) }()
	}
	for count(t, db, "delivered") < events*2 && ctx.Err() == nil {
		time.Sleep(10 * time.Millisecond)
	}
	cancel()
	for range workers {
		if err := <-errs; err != nil {
			t.Fatal(err)
		}
	}
	mu.Lock()
	defer mu.Unlock()
	if peak != workers*limit || active != 0 || len(seen) != events*2 || count(t, db, "delivered") != events*2 {
		t.Fatalf("peak=%d active=%d seen=%d", peak, active, len(seen))
	}
	for n := 1; n <= events; n++ {
		for _, route := range []string{"a", "b"} {
			if seen[fmt.Sprintf("/%s/VO-%d", route, n)] != 1 {
				t.Fatal("duplicate or omitted delivery")
			}
		}
	}
}

func TestShutdown(t *testing.T) {
	db := isolated(t)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	start := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		close(start)
		select {
		case <-r.Context().Done():
		case <-time.After(3 * time.Second):
		}
	}))
	defer srv.Close()
	target := plugin("org.example", srv.URL)
	queue(t, db, "VO", 1, target)
	done := make(chan error, 1)
	go func() { done <- Run(ctx, db, map[string][]Target{"VO": {target}}, 1) }()
	select {
	case <-start:
		cancel()
	case err := <-done:
		t.Fatal("early worker exit", err)
	case <-time.After(3 * time.Second):
		t.Fatal("request not started")
	}
	select {
	case err := <-done:
		if err != nil || count(t, db, "sending") != 1 {
			t.Fatal("uncertain delivery lost on shutdown", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("blocked worker")
	}
	if err := Run(ctx, db, nil, 1); err != nil {
		t.Error(err)
	}
}
