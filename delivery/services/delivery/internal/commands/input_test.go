package commands

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/qymlxin/VibeOne/services/delivery/internal/domain"
)

func expectStatus(t *testing.T, err error, status int) {
	t.Helper()
	var p *domain.Problem
	if !errors.As(err, &p) || p.Status != status {
		t.Fatalf("want status %d, got %v", status, err)
	}
}

func scopeFor(id string) domain.Scope {
	members := []domain.Member{
		{ID: "PM", Name: "产品", Roles: []string{"product"}},
		{ID: "DEV", Name: "开发", Roles: []string{"developer"}},
		{ID: "QA", Name: "评审", Roles: []string{"reviewer"}},
		{ID: "SRE", Name: "运维", Roles: []string{"operator"}},
		{ID: "ADM", Name: "管理员", Roles: []string{"admin"}},
		{ID: "VIEW", Name: "访客", Roles: []string{"viewer"}},
	}
	s := domain.Scope{Project: "VO", Members: members}
	s.Member = member(s, id)
	return s
}

func TestStrictInput(t *testing.T) {
	for _, raw := range []string{
		`{}`, `null`, `{"type":"run.queue"}`,
		`{"type":"requirement.confirm","id":"R","version":1,"member":"ADM"}`,
		`{"type":"comment.add","id":"R","text":"x","text":"y"}`,
		`{"type":"comment.add","ID":"R","text":"x"}`,
		`{"type":"comment.add","id":"R","text":null}`,
		`{"type":"comment.add","id":"../R","text":"x"}`,
		`{"type":"review.check","id":"R","version":1,"verdict":"passed","evidence":"ok"}`,
		`{"type":"review.check","id":"R","version":1,"criterion":0,"verdict":"passed","evidence":"\u200B\uFE0F"}`,
		`{"type":"release.receipt","id":"R","version":1,"attempt":"D","evidence":"ok"}`,
		`{"type":"release.receipt","id":"R","version":1,"attempt":"D","evidence":"ok","success":null}`,
		`{"type":"review.decide","id":"R","version":1,"outcome":"noop","reason":"ok"}`,
		`{"type":"review.decide","id":"R","version":1,"outcome":"approve","reason":"\ud800"}`,
		`{"type":"review.decide","id":"R","version":1,"outcome":"return","reason":"fix","reopened":["T","T"]}`,
		`{"type":"review.submit","id":"R","version":0}`,
		`{"type":"task.move","id":"R","version":1,"taskId":"T","status":"done","evidence":"abc\u0000"}`,
		`{"type":"requirement.create","value":{},"items":["a","a"]}`,
		`{"type":"requirement.create","value":{},"items":[null]}`,
		`{"type":"intake.restore","items":[]}`,
	} {
		_, err := decode([]byte(raw))
		if err == nil {
			t.Errorf("accepted %q", raw)
		}
	}
	for _, raw := range []string{
		`{"type":"review.check","id":"R","version":1,"verdict":"passed","evidence":"ok","criterion":0}`,
		`{"type":"release.receipt","id":"R","version":1,"attempt":"D","evidence":"ok","success":false}`,
	} {
		if _, err := decode([]byte(raw)); err != nil {
			t.Errorf("rejected %q: %v", raw, err)
		}
	}
}

func TestDefinitionBoundaries(t *testing.T) {
	value := `{"title":"需求","description":"范围","priority":0,"owner":"DEV","criteria":["通过"]}`
	s := scopeFor("PM")
	for _, change := range [][2]string{
		{`"priority":0,`, ""}, {`"priority":0`, `"priority":4`},
		{`"owner"`, `"owner":"DEV","owner"`}, {`"DEV"`, `"VIEW"`}, {`"DEV"`, `"MISSING"`},
		{`"通过"`, ""}, {`"通过"`, `"  "`}, {"需求", `第一行\n第二行`}, {"需求", strings.Repeat("🍎", 91)},
		{"}", `,"stage":"done"}`}, {"}", `,"due":"2026-02-29"}`}, {"}", `,"due":"20261201"}`},
	} {
		c := command{Value: json.RawMessage(strings.Replace(value, change[0], change[1], 1))}
		_, err := c.definition(s)
		expectStatus(t, err, 400)
	}
	if _, err := (command{Value: json.RawMessage(strings.Replace(value, "需求", strings.Repeat("🍎", 90), 1))}).definition(s); err != nil {
		t.Fatal(err)
	}
}

func TestPlanAndFrozenReview(t *testing.T) {
	pm, developer, admin := scopeFor("PM"), scopeFor("DEV"), scopeFor("ADM")
	r := requirement{definition: definition{Criteria: []string{"验收"}}, Stage: "design"}
	step := func(c command, s domain.Scope, status int) {
		t.Helper()
		// Each failed transaction discards the in-memory aggregate as well.
		raw, _ := json.Marshal(r)
		var next requirement
		if err := json.Unmarshal(raw, &next); err != nil {
			t.Fatal(err)
		}
		err := next.transition(c, s, timestamp())
		if status != 0 {
			expectStatus(t, err, status)
			return
		}
		if err != nil {
			t.Fatal(err)
		}
		next.Version++
		r = next
	}
	save := func(deps string, id string) command {
		return command{Type: "task.save", TaskID: id, Value: json.RawMessage(`{"title":"工作项","owner":"DEV","role":"backend","dependencies":` + deps + `,"criterionIndices":[0]}`)}
	}
	propose := command{Type: "design.save", Value: json.RawMessage(`{"solution":"方案","validation":"已验证","risks":"风险"}`)}
	submit := command{Type: "review.submit"}
	step(submit, pm, 409)
	step(propose, scopeFor("VIEW"), 403)
	step(propose, admin, 0)
	step(submit, pm, 400)
	step(save(`["T-0"]`, ""), pm, 400)
	step(save(`[]`, ""), pm, 0)
	step(save(`["T-1"]`, ""), pm, 0)
	step(save(`["T-2"]`, "T-1"), developer, 400)
	step(save(`["T-2"]`, "T-2"), developer, 400)
	step(save(`["T-1","T-1"]`, "T-2"), developer, 400)
	for _, bad := range []string{
		`{"title":"工作项","owner":"PM","role":"backend","dependencies":[]}`,
		`{"title":"工作项","owner":"DEV","role":"backend","dependencies":[],"criterionIndices":[1]}`,
		`{"title":"工作项","owner":"DEV","role":"backend","dependencies":[],"criterionIndices":[0,0]}`,
		`{"title":"工作项","owner":"DEV","role":"backend","dependencies":[],"criterionIndices":[null]}`,
		`{"title":"工作项","owner":"DEV","role":"backend","dependencies":[],"status":"done"}`,
	} {
		step(command{Type: "task.save", Value: json.RawMessage(bad)}, pm, 400)
	}
	step(command{Type: "task.remove", TaskID: "T-1"}, pm, 409)
	step(command{Type: "task.remove", TaskID: "T-2"}, pm, 0)
	step(save(`["T-1"]`, ""), pm, 0)
	if r.Tasks[1].ID != "T-3" {
		t.Fatal("removed task ID was reused")
	}
	step(submit, developer, 0)
	step(propose, pm, 409)
	step(command{Type: "review.decide", Outcome: "approve", Reason: "reason"}, admin, 403)
	step(command{Type: "review.decide", Outcome: "return", Reason: "reason"}, scopeFor("QA"), 0)
	step(submit, developer, 409)
	step(propose, pm, 0)
	step(submit, developer, 0)
	step(command{Type: "review.decide", Outcome: "approve", Reason: "reason"}, scopeFor("QA"), 0)
	step(command{Type: "task.move", TaskID: "T-1", Status: "doing"}, developer, 0)
	if r.Designs[0].SubmittedPlan[0].Status != "todo" || r.Designs[1].SubmittedPlan[0].Status != "todo" {
		t.Fatal("frozen design changed")
	}
}

func TestRoleAndApprovalBoundaries(t *testing.T) {
	for _, v := range []struct {
		id, role string
		ok       bool
	}{
		{"SRE", "sre", true}, {"SRE", "qa", false}, {"QA", "qa", true}, {"QA", "frontend", false},
		{"ADM", "unknown", false}, {"DEV", "qa", true}, {"DEV", "sre", true}, {"VIEW", "sre", false},
	} {
		if canTake(scopeFor(v.id).Member, v.role) != v.ok {
			t.Errorf("%v", v)
		}
	}
	r := requirement{Stage: "acceptance", definition: definition{Criteria: []string{"ok"}}, SubmittedRevision: 1, SubmittedBy: &actor{ID: "DEV"}, Tasks: []task{{CompletedBy: &actor{ID: "ADM"}}}, Designs: []design{{}}}
	admin := scopeFor("ADM")
	expectStatus(t, r.transition(command{Type: "review.check", Criterion: 0, Verdict: "passed", Evidence: "done"}, admin, timestamp()), 403)
	expectStatus(t, r.transition(command{Type: "review.decide", Outcome: "approve", Reason: "ok"}, admin, timestamp()), 403)
	r.Checks = []check{{Revision: 2, Criterion: 0, Verdict: "passed"}}
	if r.passed() {
		t.Fatal("accepted checks from another submission")
	}
	r.Stage = "release"
	r.Releases = []release{{Environment: "manual", TargetRevision: manualTarget, Production: true, Delivery: "manual", State: "deploying"}}
	expectStatus(t, r.transition(command{Type: "release.receipt", Success: true, Evidence: "ok"}, admin, timestamp()), 403)
}
