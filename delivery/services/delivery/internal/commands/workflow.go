package commands

import (
	"encoding/json"
	"slices"
	"strconv"

	"github.com/qymlxin/VibeOne/services/delivery/internal/domain"
)

func (r *requirement) transition(c command, scope domain.Scope, now string) error {
	m := scope.Member
	by := who(m)
	switch c.Type {
	case "requirement.update", "requirement.confirm":
		if !m.Allowed("product") {
			return denied("需要产品权限")
		}
		if r.Stage != "definition" {
			return conflict("需求范围已冻结")
		}
		if c.Type == "requirement.update" {
			d, err := c.definition(scope)
			if err != nil {
				return err
			}
			r.definition = d
		} else {
			if !member(scope, r.Owner).Allowed("product", "developer", "reviewer", "operator") {
				return invalid("请先调整需求负责人")
			}
			r.Stage = "design"
		}
		return nil
	case "design.save", "task.save", "task.remove":
		if !m.Allowed("product", "developer") {
			return denied("需要产品或开发权限")
		}
		if r.Stage != "design" {
			return conflict("当前阶段不可修改方案或任务计划")
		}
		if c.Type != "design.save" {
			return r.plan(c, scope)
		}
		if len(r.Designs) >= 100 {
			return conflict("方案历史已达上限，请拆分新需求")
		}
		var p proposal
		if json.Unmarshal(c.Value, &p) != nil || !shape(c.Value, "solution validation risks") ||
			!clean(&p.Solution, 12000, false) || !clean(&p.Validation, 12000, false) || !clean(&p.Risks, 12000, false) {
			return invalid("请保存方案、验证依据与风险")
		}
		r.Designs = append(r.Designs, design{proposal: p, Author: by, At: now, Revision: len(r.Designs) + 1})
		return nil
	case "task.move":
		return r.move(c, m)
	case "review.submit":
		return r.submit(c, scope)
	case "review.check", "review.decide":
		return r.review(c, m, now)
	case "release.plan", "release.decide", "release.dispatch", "release.receipt", "release.rollback", "release.close", "release.rework":
		return r.release(c, m, now)
	}
	return invalid("不支持此命令")
}

func canTake(m domain.Member, role string) bool {
	switch role {
	case "frontend", "backend", "developer":
		return m.Allowed("developer")
	case "qa":
		return m.Allowed("reviewer", "developer")
	case "sre":
		return m.Allowed("operator", "developer")
	}
	return false
}

func (r *requirement) task(id string) *task {
	for i := range r.Tasks {
		if r.Tasks[i].ID == id {
			return &r.Tasks[i]
		}
	}
	return nil
}

func (r *requirement) plan(c command, scope domain.Scope) error {
	target := r.task(c.TaskID)
	if c.TaskID != "" && target == nil {
		return invalid("任务不属于当前需求")
	}
	if c.Type == "task.remove" {
		for _, t := range r.Tasks {
			if slices.Contains(t.Dependencies, c.TaskID) {
				return conflict("请先解除其他任务的依赖")
			}
		}
		r.Tasks = slices.DeleteFunc(r.Tasks, func(t task) bool { return t.ID == c.TaskID })
		return nil
	}
	var a assignment
	if json.Unmarshal(c.Value, &a) != nil || !shape(c.Value, "title role owner dependencies criterionIndices?") ||
		!clean(&a.Title, 180, true) || !validIDs(a.Dependencies, 50) || !canTake(member(scope, a.Owner), a.Role) {
		return invalid("请核对任务标题、依赖与负责人权限")
	}
	if target == nil {
		if len(r.Tasks) >= 100 {
			return conflict("每项需求最多 100 个任务")
		}
		r.TaskSequence++
		r.Tasks = append(r.Tasks, task{ID: "T-" + strconv.Itoa(r.TaskSequence), Status: "todo"})
		target = &r.Tasks[len(r.Tasks)-1]
	}
	if a.CriterionIndices == nil {
		a.CriterionIndices = target.CriterionIndices
	}
	if len(a.CriterionIndices) > len(r.Criteria) {
		return invalid("请核对关联标准")
	}
	slices.Sort(a.CriterionIndices)
	for i, n := range a.CriterionIndices {
		if n < 0 || n >= len(r.Criteria) || i > 0 && n == a.CriterionIndices[i-1] {
			return invalid("请关联本需求内不重复的标准")
		}
	}
	target.assignment = a
	return r.validPlan(scope)
}

// Validate the whole graph, including disconnected components and newly edited
// edges. DFS depth is bounded by the per-requirement task limit.
func (r *requirement) validPlan(scope domain.Scope) error {
	if len(r.Tasks) == 0 || len(r.Tasks) > 100 {
		return invalid("需拆分 1 到 100 个任务")
	}
	index := make(map[string][]string, len(r.Tasks))
	for _, t := range r.Tasks {
		if _, ok := index[t.ID]; ok || !canTake(member(scope, t.Owner), t.Role) || t.Status != "todo" {
			return invalid("请核对计划中的任务和负责人权限")
		}
		index[t.ID] = t.Dependencies
	}
	color := map[string]int{}
	var visit func(string) bool
	visit = func(id string) bool {
		if color[id] == 2 {
			return true
		}
		edges, ok := index[id]
		if !ok || color[id] == 1 {
			return false
		}
		color[id] = 1
		for _, edge := range edges {
			if !visit(edge) {
				return false
			}
		}
		color[id] = 2
		return true
	}
	for id := range index {
		if !visit(id) {
			return invalid("任务依赖不存在或存在循环依赖")
		}
	}
	return nil
}

func (r *requirement) move(c command, m domain.Member) error {
	if r.Stage != "development" {
		return conflict("当前阶段不可推进任务")
	}
	t := r.task(c.TaskID)
	if t == nil {
		return invalid("任务不属于当前需求")
	}
	if !canTake(m, t.Role) {
		return denied("无权执行此任务")
	}
	if c.Status != "doing" && c.Status != "done" {
		return invalid("请选择进行中或已完成")
	}
	if t.Status == "done" || t.Status == c.Status {
		return conflict("任务状态不允许此变更")
	}
	for _, id := range t.Dependencies {
		if dep := r.task(id); dep == nil || dep.Status != "done" {
			return conflict("请先完成前置任务")
		}
	}
	if c.Status == "done" {
		if c.Evidence == "" {
			return invalid("请提交任务完成证据")
		}
		by := who(m)
		t.CompletedBy = &by
		t.Evidence = c.Evidence
	}
	t.Status = c.Status
	return nil
}
