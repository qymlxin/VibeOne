package reviewassist

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/qymlxin/VibeOne/services/delivery/internal/domain"
)

type lab struct {
	*testing.T
	db *pgxpool.Pool
	p  Policy
	s  domain.Scope
}

func policy() Policy {
	members := []domain.Member{}
	for _, id := range []string{"reviewer", "developer", "other", "viewer", "admin"} {
		role := id
		if role == "other" {
			role = "developer"
		}
		members = append(members, domain.Member{ID: id, Name: "test-" + id, Roles: []string{role}})
	}
	return Policy{Project: "VO", Origin: "https://review.invalid", Engines: []string{"codex", "claude"}, DailyLimit: 5, Members: members}
}

func setup(t *testing.T) *lab {
	t.Helper()
	dsn := os.Getenv("VIBEONE_TEST_DSN")
	if dsn == "" {
		t.Skip("Set VIBEONE_TEST_DSN to a disposable PostgreSQL database")
	}
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal("Invalid test DSN")
	}
	schema := "review_" + strings.ToLower(rand.Text())
	cfg.ConnConfig.RuntimeParams["search_path"] = schema
	cfg.ConnConfig.RuntimeParams["statement_timeout"] = "3000"
	cfg.MaxConns = 10
	pool, err := pgxpool.NewWithConfig(t.Context(), cfg)
	if err != nil {
		t.Fatal("Could not open test database")
	}
	t.Cleanup(pool.Close)
	l := &lab{T: t, db: pool, p: policy()}
	l.s = domain.Scope{Project: l.p.Project, Member: l.p.Members[1], Members: l.p.Members}
	l.exec("CREATE SCHEMA " + schema)
	t.Cleanup(func() {
		if _, err := pool.Exec(context.Background(), "DROP SCHEMA "+schema+" CASCADE"); err != nil {
			t.Error(err)
		}
	})
	l.exec(`CREATE TABLE vo_requirements(project text,id text,body jsonb,PRIMARY KEY(project,id));` + Schema)
	l.exec(`INSERT INTO vo_requirements SELECT 'VO','VO-'||i,jsonb_build_object('version',1,'stage','review','title','审查','criteria',jsonb_build_array('可测试'),'private','excluded') FROM generate_series(1,30) i`)
	return l
}
func (l *lab) exec(sql string, args ...any) {
	l.Helper()
	if _, err := l.db.Exec(l.Context(), sql, args...); err != nil {
		l.Fatal(err)
	}
}
func encode(value any) []byte {
	if value == nil {
		return nil
	}
	b, err := json.Marshal(value)
	if err != nil {
		panic(err)
	}
	return b
}
func (l *lab) machine(operation string, v any) (reply any, events []domain.Result, err error) {
	ctx := l.Context()
	err = pgx.BeginFunc(ctx, l.db, func(tx pgx.Tx) error {
		var e error
		reply, events, e = Machine(ctx, tx, l.p, operation, encode(v))
		return e
	})
	return
}
func (l *lab) send(operation string, v any) object {
	l.Helper()
	reply, _, err := l.machine(operation, v)
	if err != nil {
		l.Fatal(operation, err)
	}
	if reply == nil {
		return nil
	}
	return reply.(object)
}
func pollAs(instance string) object {
	return object{"instance": instance, "engines": []string{"codex", "claude"}, "readOnly": true}
}
func (l *lab) poll() object { l.Helper(); return l.send("poll", pollAs("host-1")) }
func (l *lab) apply(member domain.Member, v any) (result domain.Result, err error) {
	s := l.s
	s.Member = member
	ctx := l.Context()
	err = pgx.BeginFunc(ctx, l.db, func(tx pgx.Tx) error {
		var e error
		result, e = Apply(ctx, tx, s, encode(v), l.p)
		return e
	})
	return
}
func queue(id string) object {
	return object{"type": "run.queue", "engine": "codex", "version": 1, "id": id, "role": "reviewer", "instruction": "bounded-note"}
}
func (l *lab) queue(id string) domain.Result {
	l.Helper()
	r, err := l.apply(l.s.Member, queue(id))
	if err != nil {
		l.Fatal(err)
	}
	return r
}
func (l *lab) view(member domain.Member) panel {
	l.Helper()
	s := l.s
	s.Member = member
	ctx := l.Context()
	var v any
	if err := pgx.BeginFunc(ctx, l.db, func(tx pgx.Tx) error {
		var e error
		v, e = View(ctx, tx, s, l.p, "VO-1")
		return e
	}); err != nil {
		l.Fatal(err)
	}
	return v.(panel)
}
func (l *lab) guard() error {
	ctx := l.Context()
	return pgx.BeginFunc(ctx, l.db, func(tx pgx.Tx) error {
		if _, err := load(ctx, tx, l.p.Project, "VO-1", true); err != nil {
			return err
		}
		return Guard(ctx, tx, l.p.Project, "VO-1")
	})
}
func (l *lab) sweep() []domain.Result {
	l.Helper()
	var events []domain.Result
	ctx := l.Context()
	if err := pgx.BeginFunc(ctx, l.db, func(tx pgx.Tx) error {
		var e error
		events, e = Sweep(ctx, tx, l.p.Project)
		return e
	}); err != nil {
		l.Fatal(err)
	}
	return events
}
func beat(job object) object {
	return object{"id": job["id"], "lease": job["lease"], "steps": []object{{"tag": "read", "text": "private-file-name"}}}
}
func finish(job object, summary string) object {
	v := beat(job)
	v["completion"] = object{"status": "succeeded", "result": object{
		"summary": summary, "checkpoint": object{"base": strings.Repeat("a", 40), "tree": strings.Repeat("b", 40), "files": 1},
		"changes": []string{"private-change"}, "diff": "private-diff", "usage": object{"input": 3, "output": 1},
	}}
	return v
}
func code(t *testing.T, err error, want string) {
	t.Helper()
	var p *domain.Problem
	if !errors.As(err, &p) || p.Code != want {
		t.Fatalf("expected %s, got %v", want, err)
	}
}

func TestClaimOnce(t *testing.T) {
	l := setup(t)
	if err := l.guard(); err != nil {
		t.Fatal(err)
	}
	_, err := l.apply(l.s.Member, queue("VO-1"))
	code(t, err, "engine_unavailable")
	if l.poll() != nil || !l.view(l.s.Member).CanQueue {
		t.Fatal("expected ready worker")
	}
	var wg sync.WaitGroup
	var accepted atomic.Int32
	for range 12 {
		wg.Go(func() {
			r, err := l.apply(l.s.Member, queue("VO-1"))
			if err == nil {
				if r.Type != "run.queued" || r.Requirement != "VO-1" {
					t.Error("wrong audit record")
				}
				accepted.Add(1)
			} else if !errors.Is(err, busy) {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	if accepted.Load() != 1 {
		t.Fatal("duplicate queueing")
	}
	code(t, l.guard(), "active_run")
	jobs := make(chan object, 12)
	for range 12 {
		wg.Go(func() {
			r, events, err := l.machine("poll", pollAs("host-1"))
			if err != nil {
				t.Error(err)
				return
			}
			if r != nil {
				if len(events) != 1 || events[0].Type != "run.started" {
					t.Error("missing start audit")
				}
				jobs <- r.(object)
			}
		})
	}
	wg.Wait()
	if len(jobs) != 1 {
		t.Fatalf("claimed %d jobs", len(jobs))
	}
	job := <-jobs
	if job["role"] != "reviewer" || job["project"] != "VO" || !strings.Contains(job["prompt"].(string), "bounded-note") || strings.Contains(job["prompt"].(string), "excluded") {
		t.Fatal("incorrect projection")
	}
	l.exec(`UPDATE vo_review_hosts SET seen_at=clock_timestamp()-interval '42 seconds'`)
	_, _, err = l.machine("poll", pollAs("host-2"))
	code(t, err, "worker_busy")
	wrong := beat(job)
	wrong["lease"] = strings.Repeat("x", 43)
	_, _, err = l.machine("heartbeat", wrong)
	code(t, err, "lease_lost")
	if l.send("heartbeat", beat(job))["cancel"] != false {
		t.Fatal("unexpected cancellation")
	}
	var stored string
	if err := l.db.QueryRow(t.Context(), `SELECT to_jsonb(r)::text FROM vo_review_runs r`).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	for _, v := range []string{"bounded-note", job["lease"].(string), "private-file-name"} {
		if strings.Contains(stored, v) {
			t.Fatal("sensitive material persisted")
		}
	}
	result := finish(job, "发现未覆盖的分支")
	if l.send("finish", result)["status"] != "succeeded" {
		t.Fatal("missing completion")
	}
	_, _, err = l.machine("finish", result)
	code(t, err, "lease_lost")
	if err := l.guard(); err != nil {
		t.Fatal(err)
	}
	for i, m := range l.p.Members {
		panel := l.view(m)
		if i == 3 {
			if len(panel.Runs) > 0 || panel.CanQueue || len(panel.Engines) > 0 {
				t.Fatal("viewer leak")
			}
			continue
		}
		if panel.Remaining != 4 || len(panel.Runs) != 1 || !panel.CanQueue {
			t.Fatal("wrong state")
		}
		if (panel.Runs[0].Summary != "") != (i != 2) || (len(panel.Runs[0].Steps) > 0) != (i != 2) {
			t.Fatal("wrong role projection")
		}
		raw := string(encode(panel))
		if strings.Contains(raw, "private-") || strings.Contains(raw, "lease") || strings.Contains(raw, "bounded-note") {
			t.Fatal("private worker data in view")
		}
	}
}

func TestBudgetAndChanges(t *testing.T) {
	l := setup(t)
	l.p.DailyLimit = 2
	l.poll()
	_, err := l.apply(l.p.Members[3], queue("VO-1"))
	code(t, err, "forbidden")
	var count atomic.Int32
	var wg sync.WaitGroup
	for i := 1; i <= 8; i++ {
		wg.Go(func() {
			_, err := l.apply(l.s.Member, queue(fmt.Sprintf("VO-%d", i)))
			if err == nil {
				count.Add(1)
				return
			}
			var p *domain.Problem
			if !errors.As(err, &p) || p.Code != "runner_policy" {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	if count.Load() != 2 || l.view(l.s.Member).Remaining != 0 {
		t.Fatal("exceeded reservation")
	}
	first := l.poll()
	failed := beat(first)
	failed["completion"] = object{"status": "failed", "error": "sdk_error"}
	if l.send("finish", failed)["status"] != "failed" {
		t.Fatal("failure not charged")
	}
	l.p.DailyLimit = 1
	if l.poll() != nil {
		t.Fatal("lowered limit ignored")
	}
	_, err = l.apply(l.s.Member, queue("VO-9"))
	code(t, err, "runner_policy")
	l.exec("UPDATE vo_review_runs SET started_at=started_at-interval '1 day'")
	l.queue("VO-1")
	l.exec(`UPDATE vo_requirements SET body=jsonb_set(body,'{version}','2') WHERE id='VO-1'`)
	if l.poll() != nil || l.view(l.s.Member).Runs[0].Error != "assignment_changed" {
		t.Fatal("stale version ran")
	}
	l.queue("VO-2")
	l.p.Members[1].Roles = []string{"viewer"}
	if l.poll() != nil {
		t.Fatal("removed role ran")
	}
}

func TestCancelAndExpire(t *testing.T) {
	l := setup(t)
	l.poll()
	q := l.queue("VO-1")
	c := object{"type": "run.cancel", "id": q.ID}
	_, err := l.apply(l.p.Members[0], c)
	code(t, err, "not_cancellable")
	if _, err = l.apply(l.s.Member, c); err != nil {
		t.Fatal(err)
	}
	if l.poll() != nil || l.view(l.s.Member).Runs[0].Status != "cancelled" {
		t.Fatal("queued cancellation failed")
	}
	q = l.queue("VO-1")
	job := l.poll()
	c["id"] = q.ID
	if _, err = l.apply(l.p.Members[4], c); err != nil {
		t.Fatal(err)
	}
	if l.send("heartbeat", beat(job))["cancel"] != true || l.send("finish", finish(job, "late"))["status"] != "cancelled" {
		t.Fatal("late success won")
	}
	q = l.queue("VO-1")
	job = l.poll()
	l.exec(`UPDATE vo_review_runs SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1`, q.ID)
	if err := l.guard(); err != nil {
		t.Fatal(err)
	}
	_, _, err = l.machine("heartbeat", beat(job))
	code(t, err, "lease_lost")
	if l.view(l.s.Member).Runs[0].Status != "interrupted" {
		t.Fatal("expired run still active")
	}
	if events := l.sweep(); len(events) != 1 || events[0].Type != "run.interrupted" || len(l.sweep()) != 0 {
		t.Fatal("wrong sweep audit")
	}
	q = l.queue("VO-1")
	l.exec(`UPDATE vo_review_runs SET expires_at=clock_timestamp()-interval '1 minute' WHERE id=$1`, q.ID)
	idle, events, err := l.machine("poll", pollAs("host-1"))
	if err != nil || idle != nil || len(events) != 1 {
		t.Fatal("expired queue entry reclaimed")
	}
	l.queue("VO-1")
	job = l.poll()
	if l.send("finish", finish(job, job["lease"].(string)))["status"] != "failed" {
		t.Fatal("sensitive summary accepted")
	}
}
