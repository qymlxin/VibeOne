package commands

import (
	"slices"

	"github.com/qymlxin/VibeOne/services/delivery/internal/domain"
)

func (r *requirement) submit(c command, scope domain.Scope) error {
	m := scope.Member
	switch r.Stage {
	case "design":
		if !m.Allowed("developer", "product") {
			return denied("需要产品或开发权限")
		}
		if len(r.Designs) == 0 {
			return conflict("请先保存方案与验证依据")
		}
		latest := &r.Designs[len(r.Designs)-1]
		if latest.SubmittedPlan != nil {
			return conflict("方案已退回，请先保存新版本")
		}
		if err := r.validPlan(scope); err != nil {
			return err
		}
		latest.SubmittedPlan = slices.Clone(r.Tasks)
		r.Stage = "review"
	case "development":
		if !m.Allowed("developer") {
			return denied("需要开发权限")
		}
		if len(r.Tasks) == 0 {
			return conflict("请先拆分任务")
		}
		for _, t := range r.Tasks {
			if t.Status != "done" || t.CompletedBy == nil || t.Evidence == "" {
				return conflict("请完成全部任务并附上证据")
			}
		}
		if c.Evidence == "" {
			return invalid("请填写变更证据")
		}
		r.Evidence = c.Evidence
		r.Checks = nil
		r.Stage = "codeReview"
	default:
		return conflict("当前阶段不可送审")
	}
	by := who(m)
	r.SubmittedBy = &by
	r.SubmittedRevision = r.Version + 1
	return nil
}

func (r *requirement) interested(id string) bool {
	if r.SubmittedBy.ID == id {
		return true
	}
	if r.Stage == "review" {
		return r.Designs[len(r.Designs)-1].Author.ID == id
	}
	for _, t := range r.Tasks {
		if t.CompletedBy != nil && t.CompletedBy.ID == id {
			return true
		}
	}
	return false
}

func (r *requirement) passed() bool {
	if len(r.Criteria) == 0 {
		return false
	}
	passed := make([]bool, len(r.Criteria))
	for _, check := range r.Checks {
		if check.Revision == r.SubmittedRevision && check.Criterion >= 0 && check.Criterion < len(passed) {
			passed[check.Criterion] = check.Verdict == "passed"
		}
	}
	return !slices.Contains(passed, false)
}

func (r *requirement) review(c command, m domain.Member, now string) error {
	if !m.Allowed("reviewer") {
		return denied("需要评审权限")
	}
	if (r.Stage != "review" && r.Stage != "codeReview" && r.Stage != "acceptance") ||
		r.SubmittedBy == nil || r.SubmittedRevision <= 0 || len(r.Designs) == 0 {
		return conflict("没有待评审或验收的版本")
	}
	if r.interested(m.ID) {
		return denied("需要由未参与本轮送审或交付的成员独立评审")
	}
	by := who(m)
	if c.Type == "review.check" {
		if r.Stage != "acceptance" {
			return conflict("尚未进入验收阶段")
		}
		if c.Criterion < 0 || c.Criterion >= len(r.Criteria) || c.Evidence == "" ||
			(c.Verdict != "passed" && c.Verdict != "failed" && c.Verdict != "blocked") {
			return invalid("请核对验收标准、结论与实测证据")
		}
		r.Checks = append(r.Checks, check{Criterion: c.Criterion, Verdict: c.Verdict, Evidence: c.Evidence, Actor: by, At: now, Revision: r.SubmittedRevision})
		return nil
	}
	d := decision{At: now, Actor: by, Stage: r.Stage, Outcome: c.Outcome, Reason: c.Reason,
		Revision: r.SubmittedRevision, DesignRevision: len(r.Designs), Evidence: r.Evidence}
	if r.Stage == "acceptance" {
		if c.Outcome == "approve" && !r.passed() {
			return conflict("请逐条验收并全部通过")
		}
		d.Acceptance = &acceptance{Criteria: r.Criteria, Checks: append([]check{}, r.Checks...)}
	}
	if (c.Outcome == "return" && r.Stage != "review") != (len(c.Reopened) > 0) {
		return invalid("仅在退回代码或验收时必须选择至少一项任务")
	}
	if c.Outcome == "return" {
		if r.Stage == "review" {
			r.Stage = "design"
		} else {
			if err := r.reopen(c.Reopened, &d); err != nil {
				return err
			}
			r.Stage = "development"
			r.Evidence = ""
		}
	} else {
		switch r.Stage {
		case "review":
			r.Stage = "development"
		case "codeReview":
			r.Stage = "acceptance"
		case "acceptance":
			r.Stage = "release"
		}
	}
	r.Decisions = append(r.Decisions, d)
	r.Checks = nil
	return nil
}

// Invalidate downstream evidence as well as directly returned tasks. Store the
// completed tasks on the decision before resetting their live counterparts.
func (r *requirement) reopen(selected []string, d *decision) error {
	children := map[string][]string{}
	for _, t := range r.Tasks {
		for _, id := range t.Dependencies {
			children[id] = append(children[id], t.ID)
		}
	}
	affected := map[string]bool{}
	queue := slices.Clone(selected)
	for len(queue) > 0 {
		id := queue[0]
		queue = queue[1:]
		if affected[id] {
			continue
		}
		if r.task(id) == nil {
			return invalid("重开任务不属于当前需求")
		}
		affected[id] = true
		queue = append(queue, children[id]...)
	}
	for i := range r.Tasks {
		t := &r.Tasks[i]
		if !affected[t.ID] {
			continue
		}
		d.Reopened = append(d.Reopened, t.ID)
		d.PriorTasks = append(d.PriorTasks, *t)
		t.Status, t.Evidence, t.CompletedBy = "todo", "", nil
	}
	return nil
}
