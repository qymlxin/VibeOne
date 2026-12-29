package commands

import (
	"crypto/rand"

	"github.com/qymlxin/VibeOne/services/delivery/internal/domain"
)

// This profile supports one fixed non-production manual environment. Dispatch
// creates a receipt slot. It never runs a command or contacts infrastructure.
const manualTarget = "manual-v1"

func (r *requirement) release(c command, m domain.Member, now string) error {
	if r.Stage != "release" && r.Stage != "observation" {
		return conflict("尚未通过评审和验收")
	}
	var plan *release
	if len(r.Releases) > 0 {
		plan = &r.Releases[len(r.Releases)-1]
		if plan.Environment != "manual" || plan.Production || plan.Delivery != "manual" ||
			plan.TargetRevision != manualTarget || len(plan.Checks) != 0 {
			return denied("当前服务不支持此发布环境")
		}
	}
	by := who(m)
	switch c.Type {
	case "release.plan":
		if !m.Allowed("developer", "operator") {
			return denied("需要开发或运维权限")
		}
		if r.Stage != "release" || plan != nil && plan.State != "rejected" && plan.State != "rolledBack" {
			return conflict("上个计划尚未结束")
		}
		if c.Environment != "manual" {
			return denied("仅支持非生产人工验证环境")
		}
		if !clean(&c.Artifact, 180, true) || !clean(&c.Fallback, 180, true) || c.Artifact == c.Fallback || !clean(&c.Strategy, 2400, false) {
			return invalid("请填写不同的发布与回退制品和验证策略")
		}
		r.Releases = append(r.Releases, release{
			ID: rand.Text(), CreatedBy: by, At: now, State: "requested",
			Artifact: c.Artifact, Fallback: c.Fallback, Strategy: c.Strategy,
			Environment: "manual", Delivery: "manual", TargetRevision: manualTarget, Checks: []string{}, Attempts: []attempt{},
		})
		return nil
	case "release.rework":
		if !m.Allowed("reviewer") {
			return denied("需要评审权限")
		}
		if r.Stage != "release" || plan != nil && plan.State != "requested" && plan.State != "approved" && plan.State != "rejected" && plan.State != "rolledBack" {
			return conflict("已下发的计划需要核对回执或申请回滚")
		}
		d := decision{At: now, Actor: by, Outcome: "return", Stage: "release", Reason: c.Reason, Revision: r.Version}
		if plan != nil && (plan.State == "requested" || plan.State == "approved") {
			d.ReleaseID = plan.ID
			plan.State = "rejected"
		}
		return r.returnToDevelopment(d)
	}
	if plan == nil {
		return conflict("请先提出发布计划")
	}
	if c.Type == "release.decide" {
		if !m.Allowed("reviewer") {
			return denied("需要评审权限")
		}
		return r.decideRelease(plan, c, by, now)
	}
	if !m.Allowed("operator") {
		return denied("需要运维权限")
	}

	switch c.Type {
	case "release.dispatch":
		a := attempt{ID: rand.Text(), Actor: by, At: now, State: "waiting"}
		switch plan.State {
		case "approved":
			a.Action, plan.State = "deploy", "deploying"
		case "rollbackApproved":
			a.Action, plan.State = "rollback", "rollingBack"
		default:
			return conflict("尚未批准或已经下发")
		}
		plan.Attempts = append(plan.Attempts, a)
	case "release.rollback":
		if plan.State != "observing" && plan.State != "failed" && plan.State != "rollbackFailed" {
			return conflict("当前不可申请回滚")
		}
		plan.Previous, plan.RollbackBy, plan.RollbackReason = plan.State, &by, c.Reason
		plan.State = "rollbackRequested"
	case "release.receipt":
		if len(plan.Attempts) == 0 {
			return conflict("尚未下发")
		}
		a := &plan.Attempts[len(plan.Attempts)-1]
		deploy := plan.State == "deploying" && a.Action == "deploy"
		rollback := plan.State == "rollingBack" && a.Action == "rollback"
		if (!deploy && !rollback) || a.ID != c.Attempt || a.State != "waiting" {
			return conflict("没有与此次签收匹配的待确认尝试")
		}
		if c.Evidence == "" {
			return invalid("请记录本次签收证据")
		}
		a.ReceivedAt, a.ReceivedBy, a.Evidence = now, &by, c.Evidence
		if !c.Success {
			a.State = "failed"
			plan.State = "failed"
			if rollback {
				plan.State = "rollbackFailed"
			}
			return nil
		}
		a.State = "succeeded"
		if rollback {
			plan.State = "rolledBack"
			return r.returnToDevelopment(decision{At: now, Actor: by, Outcome: "return", Stage: "rollback", Reason: c.Evidence, Revision: r.Version, ReleaseID: plan.ID})
		}
		plan.State, r.Stage = "observing", "observation"
	case "release.close":
		if plan.State != "observing" || r.Stage != "observation" || len(plan.Attempts) == 0 {
			return conflict("需要成功部署并核对观察记录")
		}
		a := plan.Attempts[len(plan.Attempts)-1]
		if a.Action != "deploy" || a.State != "succeeded" || a.ReceivedBy == nil || a.Evidence == "" {
			return conflict("缺少成功部署回执")
		}
		if c.Evidence == "" {
			return invalid("请提交上线观察证据")
		}
		plan.Observed, plan.State, r.Stage = c.Evidence, "closed", "done"
	default:
		return invalid("不支持此发布命令")
	}
	return nil
}

func (r *requirement) decideRelease(plan *release, c command, by actor, now string) error {
	stage, applicant, approved, rejected := "release", plan.CreatedBy.ID, "approved", "rejected"
	if plan.State == "rollbackRequested" && plan.RollbackBy != nil {
		stage, applicant, approved, rejected = "rollback", plan.RollbackBy.ID, "rollbackApproved", plan.Previous
	} else if plan.State != "requested" {
		return conflict("没有待审批的计划")
	}
	if applicant == by.ID {
		return denied("申请人不能审批本次申请")
	}
	plan.State = rejected
	if c.Outcome == "approve" {
		plan.State = approved
	}
	r.Decisions = append(r.Decisions, decision{At: now, Actor: by, Outcome: c.Outcome, Reason: c.Reason, Stage: stage, Revision: r.Version, ReleaseID: plan.ID})
	return nil
}

func (r *requirement) returnToDevelopment(d decision) error {
	ids := make([]string, len(r.Tasks))
	for i, t := range r.Tasks {
		ids[i] = t.ID
	}
	d.Evidence = r.Evidence
	if err := r.reopen(ids, &d); err != nil {
		return err
	}
	r.Decisions = append(r.Decisions, d)
	r.Stage, r.Evidence = "development", ""
	return nil
}
