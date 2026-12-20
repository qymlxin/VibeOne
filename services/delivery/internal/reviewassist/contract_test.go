package reviewassist

import (
	"strings"
	"testing"

	"github.com/qymlxin/VibeOne/services/delivery/internal/domain"
)

func TestStrictContract(t *testing.T) {
	p := policy()
	const id = "1d035c44-9dcf-4707-b392-2f8c199911d2"
	for _, raw := range []string{
		`{"instance":"runner","engines":["codex"],"engines":["claude"]}`,
		`{"instance":"runner","ENGINES":["codex"]}`,
		`{"instance":"runner","engines":["claude",null]}`,
		`{"instance":"runner","engines":["codex","codex"]}`,
		`{"instance":"runner","engines":["codex"],"readOnly":null}`,
		`{"instance":"runner","engines":["codex"],"readOnly":false}`,
		`{"instance":"runner","engines":["codex"],"oauth":"forbidden"}`,
		`{"instance":"runner","engines":["other"]}`,
	} {
		if _, _, err := Machine(t.Context(), nil, p, "poll", []byte(raw)); err == nil {
			t.Error("bad poll accepted")
		}
	}
	for _, v := range []object{
		{"type": "run.queue", "id": "VO-1", "version": 1, "role": "developer", "engine": "codex"},
		{"type": "run.queue", "id": "EX-1", "version": 1, "role": "reviewer", "engine": "codex"},
		{"type": "run.queue", "id": "VO-1", "version": 0, "role": "reviewer", "engine": "codex"},
		{"type": "run.queue", "id": "VO-1", "version": 1, "role": "reviewer", "engine": "codex", "instruction": nil},
		{"type": "run.queue", "id": "VO-1", "version": 1, "role": "reviewer", "engine": "codex", "instruction": strings.Repeat("🚀", 1201)},
		{"type": "run.queue", "id": "VO-1", "version": 1, "role": "reviewer", "engine": "codex", "instruction": "Bearer not-a-real-token"},
		{"type": "run.cancel", "id": id, "role": "reviewer"},
	} {
		if _, err := command(encode(v), p); err == nil {
			t.Error("bad command accepted")
		}
	}
	if _, err := parsePoll([]byte(`{"instance":"worker","engines":["claude"]}`), p); err != nil {
		t.Error("original worker missing optional readOnly rejected")
	}
	if _, _, err := Machine(t.Context(), nil, Policy{}, "check", nil); err == nil {
		t.Error("enabled by default")
	}
	if _, err := Apply(t.Context(), nil, domain.Scope{Project: "ZZ"}, encode(queue("VO-1")), p); err == nil {
		t.Error("cross-project admission")
	}
	if _, err := View(t.Context(), nil, domain.Scope{Project: "ZZ"}, p, "VO-1"); err == nil {
		t.Error("cross-project read")
	}
	job := object{"id": id, "lease": strings.Repeat("a", 43)}
	for _, set := range []func(object, object){
		func(v, r object) { v["steps"] = nil },
		func(v, r object) { v["steps"] = []object{{"tag": "message", "text": "", "token": "hidden"}} },
		func(v, r object) { v["steps"] = []object{{"tag": "unsupported", "text": "void"}} },
		func(v, r object) { v["steps"] = make([]object, 31) },
		func(v, r object) { v["lease"] = "invalid" },
		func(v, r object) { v["id"] = "VO-1" },
		func(v, r object) { v["completion"] = object{"status": "failed", "error": "oops"} },
		func(v, r object) { r["summary"] = " " },
		func(v, r object) { r["summary"] = strings.Repeat("🚀", 6001) },
		func(v, r object) { r["design"] = object{"solution": "extra"} },
		func(v, r object) { r["usage"] = object{"input": 0, "output": -1} },
		func(v, r object) { r["changes"] = []any{nil} },
		func(v, r object) { r["diff"] = strings.Repeat("x", 64001) },
		func(v, r object) { r["checkpoint"].(object)["tree"] = strings.Repeat("a", 64) },
		func(v, r object) { r["checkpoint"].(object)["base"] = "abc" },
		func(v, r object) { r["checkpoint"].(object)["files"] = -1 },
	} {
		v := finish(job, "ok")
		set(v, v["completion"].(object)["result"].(object))
		if _, err := parseReceipt(encode(v), true); err == nil {
			t.Error("bad receipt accepted")
		}
	}
}

func TestIsolationAndPolicy(t *testing.T) {
	l := setup(t)
	l.poll()
	v := queue("VO-1")
	v["engine"] = "claude"
	if _, err := l.apply(l.s.Member, v); err != nil {
		t.Fatal(err)
	}
	l.p.Engines = []string{"codex"}
	ask := object{"instance": "host-1", "engines": []string{"codex"}}
	if l.send("poll", ask) != nil || l.view(l.s.Member).Runs[0].Error != "policy_changed" {
		t.Fatal("disabled engine ran")
	}
	l.p = policy()
	l.poll()
	if _, err := l.apply(l.s.Member, v); err != nil {
		t.Fatal(err)
	}
	job := l.poll()
	if job["engine"] != "claude" {
		t.Fatal("wrong engine")
	}
	l.p.Project = "ZZ"
	if l.poll() != nil {
		t.Fatal("wrong project claimed")
	}
	_, _, err := l.machine("finish", finish(job, "cross-project"))
	code(t, err, "lease_lost")
	l.p.Project = "VO"
	for range 5 {
		v := beat(job)
		steps := []object{}
		for range 30 {
			steps = append(steps, object{"tag": "message", "text": "private"})
		}
		v["steps"] = steps
		l.send("heartbeat", v)
	}
	if len(l.view(l.s.Member).Runs[0].Steps) != 100 {
		t.Fatal("progress not bounded")
	}
	l.exec(`UPDATE vo_review_runs SET started_at=clock_timestamp()-interval '3590 seconds' WHERE status='running'`)
	l.send("heartbeat", beat(job))
	var bounded bool
	if err := l.db.QueryRow(t.Context(), `SELECT expires_at<=started_at+interval '1 hour' FROM vo_review_runs WHERE status='running'`).Scan(&bounded); err != nil || !bounded {
		t.Fatal("heartbeat exceeded hour")
	}
	unexpected := beat(job)
	unexpected["steps"] = []object{{"tag": "edit", "text": "changed"}}
	if l.send("heartbeat", unexpected)["cancel"] != true {
		t.Fatal("edit ignored")
	}
	if l.send("finish", finish(job, "late"))["status"] != "cancelled" {
		t.Fatal("accepted unsafe result")
	}
}
