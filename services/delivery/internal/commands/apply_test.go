package commands

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/qymlxin/VibeOne/services/delivery/internal/database"
	"github.com/qymlxin/VibeOne/services/delivery/internal/domain"
)

type lab struct {
	t    *testing.T
	pool *pgxpool.Pool
	ctx  context.Context
}

func testDB(t *testing.T) lab {
	t.Helper()
	dsn := os.Getenv("VIBEONE_TEST_DSN")
	if dsn == "" {
		t.Skip("VIBEONE_TEST_DSN is required for PostgreSQL tests")
	}
	ctx, stop := context.WithTimeout(t.Context(), 30*time.Second)
	t.Cleanup(stop)
	base, err := pgx.Connect(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = base.Close(context.Background()) })
	schema := "commands_" + strings.ToLower(rand.Text())
	if _, err = base.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := base.Exec(context.Background(), "DROP SCHEMA "+schema+" CASCADE"); err != nil {
			t.Error(err)
		}
	})
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	cfg.ConnConfig.RuntimeParams["search_path"] = schema
	cfg.MaxConns = 12
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if err := database.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	return lab{t, pool, ctx}
}

func (l lab) run(s domain.Scope, raw string) (result domain.Result, err error) {
	err = pgx.BeginFunc(l.ctx, l.pool, func(tx pgx.Tx) error {
		var e error
		result, e = Apply(l.ctx, tx, s, []byte(raw))
		return e
	})
	return
}

func (l lab) must(user, raw string) domain.Result {
	l.t.Helper()
	r, err := l.run(scopeFor(user), raw)
	if err != nil {
		l.t.Fatalf("%s %s: %v", user, raw, err)
	}
	if r.ID == "" || r.Type == "" || r.Note == "" || strings.Contains(r.Note, "PRIVATE") {
		l.t.Fatalf("invalid result %#v", r)
	}
	return r
}

func (l lab) read(id string) requirement {
	l.t.Helper()
	var r requirement
	err := l.pool.QueryRow(l.ctx, "SELECT body FROM vo_requirements WHERE project='VO' AND id=$1", id).Scan(&r)
	if err != nil {
		l.t.Fatal(err)
	}
	return r
}

func create(items ...string) string {
	ids, _ := json.Marshal(append([]string{}, items...))
	return fmt.Sprintf(`{"type":"requirement.create","items":%s,"value":{"title":"PRIVATE 客户需求","description":"场景","priority":2,"owner":"PM","criteria":["核对导出"]}}`, ids)
}

func envelope(id string, version int, op string) string {
	return fmt.Sprintf(`{"id":%q,"version":%d,"type":%s}`, id, version, op)
}

func (l lab) step(user, id string, op string, status int) requirement {
	l.t.Helper()
	before := l.read(id)
	saved, err := l.run(scopeFor(user), envelope(id, before.Version, op))
	after := l.read(id)
	if status != 0 {
		expectStatus(l.t, err, status)
		if after.Version != before.Version {
			l.t.Fatal("failed command saved")
		}
	} else if err != nil || saved.ID != id || saved.Version != before.Version+1 || saved.Version != after.Version {
		l.t.Fatalf("%s %s: %#v %v", user, op, saved, err)
	}
	return after
}

const approve = `"review.decide","outcome":"approve","reason":"核对通过"`
const plan = `"release.plan","environment":"manual","artifact":"v2","fallback":"v1","strategy":"分批验证"`
const authorize = `"release.decide","outcome":"approve","reason":"同意"`

func TestPostgresHumanDelivery(t *testing.T) {
	l := testDB(t)
	source := l.must("DEV", `{"type":"intake.add","text":"PRIVATE 原始客户消息"}`)
	id := l.must("PM", create(source.ID)).ID
	step := func(user, op string, status int) requirement { t.Helper(); return l.step(user, id, op, status) }
	step("DEV", `"requirement.confirm"`, 403)
	step("PM", `"requirement.confirm"`, 0)
	step("ADM", `"design.save","value":{"solution":"导出","validation":"已验证原型","risks":"兼容性"}`, 0)
	step("DEV", `"task.save","value":{"title":"接口","role":"backend","owner":"DEV","dependencies":[],"criterionIndices":[0]}`, 0)
	step("DEV", `"task.save","value":{"title":"网页","role":"frontend","owner":"DEV","dependencies":["T-1"]}`, 0)
	step("DEV", `"review.submit"`, 0)
	step("ADM", approve, 403)
	step("QA", approve, 0)
	step("DEV", `"task.move","taskId":"T-2","status":"doing"`, 409)
	step("QA", `"task.move","taskId":"T-1","status":"doing"`, 403)
	step("DEV", `"task.move","taskId":"T-1","status":"doing"`, 0)
	step("DEV", `"task.move","taskId":"T-1","status":"done"`, 400)
	step("DEV", `"review.submit","evidence":"PR"`, 409)
	complete := func() {
		for _, taskID := range []string{"T-1", "T-2"} {
			step("ADM", fmt.Sprintf(`"task.move","taskId":%q,"status":"done","evidence":"PRIVATE tests"`, taskID), 0)
		}
		step("DEV", `"review.submit"`, 400)
		step("DEV", `"review.submit","evidence":"PR"`, 0)
		step("ADM", approve, 403)
		step("QA", approve, 0)
	}
	complete()
	check := `"review.check","criterion":0,"verdict":"passed","evidence":"文件一致"`
	step("QA", approve, 409)
	step("ADM", check, 403)
	step("QA", check, 0)
	step("QA", `"review.check","criterion":0,"verdict":"failed","evidence":"发现问题"`, 0)
	step("QA", approve, 409)
	step("QA", `"review.decide","outcome":"return","reason":"修复"`, 400)
	r := step("QA", `"review.decide","outcome":"return","reason":"修复","reopened":["T-1"]`, 0)
	last := r.Decisions[len(r.Decisions)-1]
	if len(last.PriorTasks) != 2 || last.PriorTasks[1].Evidence == "" || r.Tasks[1].Status != "todo" || len(last.Acceptance.Checks) != 2 || r.Checks != nil {
		t.Fatal("rework lost evidence")
	}
	complete()
	step("QA", approve, 409)
	step("QA", check, 0)
	step("QA", approve, 0)
	step("DEV", strings.Replace(plan, "manual", "prod", 1), 403)
	step("ADM", plan, 0)
	step("ADM", authorize, 403)
	step("SRE", `"release.dispatch"`, 409)
	step("QA", authorize, 0)
	step("DEV", `"release.dispatch"`, 403)
	r = step("SRE", `"release.dispatch"`, 0)
	a := r.Releases[0].Attempts[0].ID
	step("SRE", `"release.receipt","attempt":"old","success":true,"evidence":"ok"`, 409)
	receipt := fmt.Sprintf(`"release.receipt","attempt":%q,"success":true,"evidence":"签收"`, a)
	step("SRE", receipt, 0)
	step("SRE", receipt, 409)
	step("SRE", `"release.rollback","reason":"检查问题"`, 0)
	step("QA", `"release.decide","outcome":"return","reason":"未发现异常"`, 0)
	r = step("SRE", `"release.close","evidence":"核对通过"`, 0)
	if r.Stage != "done" || r.Releases[0].State != "closed" {
		t.Fatal("delivery not completed")
	}
	l.must("DEV", fmt.Sprintf(`{"type":"comment.add","id":%q,"text":"PRIVATE follow up"}`, id))
	if l.read(id).Version != r.Version {
		t.Error("comment changed requirement revision")
	}
}

func (l lab) race(user string, inputs ...string) string {
	l.t.Helper()
	start := make(chan struct{})
	out := make(chan error, len(inputs))
	for _, raw := range inputs {
		go func() { <-start; _, err := l.run(scopeFor(user), raw); out <- err }()
	}
	close(start)
	ok := 0
	var code string
	for range inputs {
		if err := <-out; err != nil {
			expectStatus(l.t, err, 409)
			var p *domain.Problem
			if errors.As(err, &p) {
				code = p.Code
			}
		} else {
			ok++
		}
	}
	if ok != 1 {
		l.t.Fatalf("race had %d winners", ok)
	}
	return code
}

func TestPostgresProjectIsolationAndTriageRace(t *testing.T) {
	l := testDB(t)
	a := l.must("PM", `{"type":"intake.add","text":"first"}`).ID
	b := l.must("PM", `{"type":"intake.add","text":"second"}`).ID
	l.must("PM", fmt.Sprintf(`{"type":"intake.dismiss","items":[%q],"reason":"ignore"}`, a))
	l.must("PM", fmt.Sprintf(`{"type":"intake.restore","items":[%q]}`, a))
	_, err := l.run(scopeFor("VIEW"), create(a))
	expectStatus(t, err, 403)
	_, err = l.run(scopeFor("PM"), create(a, "MISSING"))
	expectStatus(t, err, 409)
	l.race("PM", create(a, b), create(b, a), create(a), create(a, b))
	var linked, created int
	err = l.pool.QueryRow(l.ctx, `SELECT count(*),(SELECT count(*) FROM vo_requirements)
	  FROM vo_intake WHERE body->>'requirement'='VO-1' AND NOT (body ? 'reason')`).Scan(&linked, &created)
	if err != nil || created != 1 || linked < 1 {
		t.Fatalf("conversion/rollback %d %d %v", linked, created, err)
	}
	other := scopeFor("PM")
	other.Project = "OTHER"
	_, err = l.run(other, `{"type":"comment.add","id":"VO-1","text":"unrelated"}`)
	expectStatus(t, err, 404)
	_, err = l.run(other, envelope("VO-1", 1, `"requirement.confirm"`))
	expectStatus(t, err, 404)
	cmd := envelope("VO-1", 1, `"requirement.confirm"`)
	if code := l.race("PM", cmd, cmd, cmd, cmd, cmd); code != "version_conflict" {
		t.Fatal(code)
	}
	id := l.must("PM", create()).ID
	if id != "VO-2" {
		t.Fatalf("counter consumed on rollback %s", id)
	}
	if linked == 1 {
		l.step("PM", id, fmt.Sprintf(`"intake.link","items":[%q]`, b), 0)
	}
	if _, err = l.pool.Exec(l.ctx, `UPDATE vo_requirements SET body=body || '{"build":{}}' WHERE id=$1`, id); err != nil {
		t.Fatal(err)
	}
	l.step("PM", id, `"requirement.confirm"`, 409)
}

func TestPostgresApprovalRacesAndRollback(t *testing.T) {
	l := testDB(t)
	for _, id := range []string{"VO-1", "VO-2"} {
		r := requirement{
			record:     record{ID: id, Version: 1, CreatedAt: timestamp(), UpdatedAt: timestamp()},
			definition: definition{Title: "功能", Criteria: []string{"验收"}, Owner: "PM"},
			Stage:      "review", Designs: []design{{Author: actor{ID: "DEV"}}}, Tasks: []task{{ID: "T-1", Status: "done", Evidence: "ok"}},
			SubmittedBy: &actor{ID: "PM"}, SubmittedRevision: 1, Decisions: []decision{}, Releases: []release{},
		}
		if _, err := l.pool.Exec(l.ctx, `INSERT INTO vo_requirements(project,id,body) VALUES ('VO',$1,$2)`, id, r); err != nil {
			t.Fatal(err)
		}
		cmd := envelope(id, 1, approve)
		if code := l.race("QA", cmd, cmd, cmd, cmd); code != "version_conflict" {
			t.Fatal(code)
		}
		if r = l.read(id); len(r.Decisions) != 1 {
			t.Fatal("lost update")
		}
		// Fast-forward only this fixture to the scheduling boundary.
		if _, err := l.pool.Exec(l.ctx, `UPDATE vo_requirements SET body=jsonb_set(body,'{stage}','"release"') WHERE id=$1`, id); err != nil {
			t.Fatal(err)
		}
		l.step("SRE", id, plan, 0)
	}
	if code := l.race("QA", envelope("VO-1", 3, authorize), envelope("VO-2", 3, authorize)); code != "environment_busy" {
		t.Fatal(code)
	}
	id, other := "VO-1", "VO-2"
	if l.read(id).Releases[0].State != "approved" {
		id, other = other, id
	}
	step := func(user, op string) requirement { t.Helper(); return l.step(user, id, op, 0) }
	r := step("SRE", `"release.dispatch"`)
	step("SRE", fmt.Sprintf(`"release.receipt","attempt":%q,"success":false,"evidence":"失败"`, r.Releases[0].Attempts[0].ID))
	step("ADM", `"release.rollback","reason":"回滚"`)
	l.step("ADM", id, authorize, 403)
	step("QA", authorize)
	r = step("SRE", `"release.dispatch"`)
	r = step("SRE", fmt.Sprintf(`"release.receipt","attempt":%q,"success":true,"evidence":"恢复"`, r.Releases[0].Attempts[1].ID))
	if r.Stage != "development" || r.Tasks[0].Status != "todo" || r.Releases[0].State != "rolledBack" {
		t.Fatal("rollback state")
	}
	l.step("QA", other, authorize, 0)
}
