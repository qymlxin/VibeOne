import { adoptReply } from './reply-decisions.ts'
import type { WorkCommand } from '../../packages/contracts/commands.ts'
import {
  acceptanceProgress,
  allowed,
  taskPermissions,
  type TaskRole,
  reviewConflict,
  type Requirement,
  type Stage,
  type Task,
} from '../../packages/contracts/model.ts'
import { numberOfChecks, completeWalkthrough } from '../../packages/contracts/screens.ts'
import { retainedQuestions } from './clarifications.ts'
import { openQuestions, unresolved } from '../../packages/contracts/clarifications.ts'
import { criterionNumbers } from '../../packages/contracts/criteria-map.ts'
import { pendingFindings } from '../../packages/contracts/review-threads.ts'
import { resetTasks, reworkNote } from './rework.ts'
import { finishTask, linkedTaskCheckpoints } from './task-proof.ts'
import { recordFinding } from './review-threads.ts'
import { bindBuild } from './builds.ts'
import { authorize } from './config.ts'
import {
  type Context,
  actor,
  existingMember,
  requireCoordinator,
  loadRequirement,
  noActiveRun,
  update,
} from './context.ts'
import { requireThat } from './errors.ts'

function at(item: Requirement, ...stages: Stage[]) {
  requireThat(stages.includes(item.stage), '当前阶段不允许此操作', 409)
}

export function taskById(item: Requirement, id: string): Task {
  const task = item.tasks.find((t) => t.id === id)
  requireThat(task, '任务不属于当前需求')
  return task
}
function validateGraph(item: Requirement) {
  requireThat(item.tasks.length <= 100, '每项需求最多 100 个任务，请拆分需求')
  const visited = new Set<string>(),
    path = new Set<string>()
  function visit(task: Task) {
    if (visited.has(task.id)) return
    requireThat(!path.has(task.id), '存在循环依赖，请重新选择前置任务')
    path.add(task.id)
    for (const id of task.dependencies) visit(taskById(item, id))
    path.delete(task.id)
    visited.add(task.id)
  }
  item.tasks.forEach(visit)
}
export function ready(item: Requirement, task: Task) {
  requireThat(
    task.dependencies.every((id) => taskById(item, id).status === 'done'),
    '请先完成全部前置任务',
    409,
  )
}
// Returning a prerequisite also invalidates any evidence that depended on it.
export function reopen(item: Requirement, ids: string[]) {
  return resetTasks(item, ids).prior.map((t) => t.id)
}

function validateOwner(ctx: Context, owner: string, role: TaskRole) {
  const member = existingMember(ctx.project, owner)
  requireThat(allowed(member, ...taskPermissions(role)), '请选择有权执行该任务的成员')
}
function planTasks(
  ctx: Context,
  item: Requirement,
  command: Extract<WorkCommand, { type: 'task.save' | 'task.remove' | 'task.import' }>,
) {
  at(item, 'design')
  const nextId = () => 'T-' + ++item.taskSequence
  let message: string
  switch (command.type) {
    case 'task.save': {
      validateOwner(ctx, command.value.owner, command.value.role)
      const { criterionIndices, ...fields } = command.value
      const target: Task = command.taskId
        ? taskById(item, command.taskId)
        : { ...fields, id: nextId(), status: 'todo' }
      const before = criterionNumbers(target.criterionIndices)
      if (criterionIndices !== undefined) {
        requireThat(
          criterionIndices.every(
            (i) => Number.isInteger(i) && i >= 0 && i < item.criteria.length,
          ) && new Set(criterionIndices).size === criterionIndices.length,
          '请选择本需求内不重复的验收标准',
        )
        if (criterionIndices.length)
          target.criterionIndices = [...criterionIndices].sort((a, b) => a - b)
        else delete target.criterionIndices
      }
      if (command.taskId) Object.assign(target, fields)
      else item.tasks.push(target)
      const after = criterionNumbers(target.criterionIndices)
      message = target.title
      if (before !== after)
        message += ' · ' + target.id + ' · 关联标准 ' + (before || '无') + ' → ' + (after || '无')
      break
    }
    case 'task.remove': {
      const target = taskById(item, command.taskId)
      requireThat(
        !item.tasks.some((t) => t.dependencies.includes(target.id)),
        '请先解除其他任务对此任务的依赖',
      )
      item.tasks = item.tasks.filter((t) => t !== target)
      message = target.title
      if (target.criterionIndices?.length)
        message +=
          ' · ' + target.id + ' · 移除关联标准 ' + criterionNumbers(target.criterionIndices)
      break
    }
    case 'task.import': {
      requireThat(!!command.owner !== !!command.owners, '请选择统一负责人或逐项指派')
      const owners = command.owners ?? command.items.map(() => command.owner!)
      requireThat(owners.length === command.items.length, '请为每项任务指派一名成员')
      command.items.forEach((t, i) => validateOwner(ctx, owners[i]!, t.role))
      const ids = command.items.map(nextId)
      command.items.forEach((t, i) =>
        item.tasks.push({
          id: ids[i]!,
          title: t.title,
          role: t.role,
          owner: owners[i]!,
          dependencies: t.after.map((index) => ids[index]!),
          status: 'todo',
        }),
      )
      message = '采纳任务计划 · ' + ids.length
    }
  }
  validateGraph(item)
  return message
}

export function work(ctx: Context, c: WorkCommand) {
  const { store, member, project } = ctx
  const item = loadRequirement(ctx, c, 'developer', 'product', 'reviewer', 'operator')
  const by = actor(member)
  noActiveRun(ctx, item.id)
  let note: string
  switch (c.type) {
    case 'requirement.update': {
      authorize(member, 'product')
      at(item, 'definition')
      requireCoordinator(project, c.value.owner)
      const previous = item.owner
      item.clarifications = retainedQuestions(
        ctx,
        item.version + 1,
        item.clarifications,
        c.questions,
      )
      Object.assign(item, { due: undefined }, c.value)
      note =
        previous === item.owner ? item.title : item.title + ' · ' + previous + ' → ' + item.owner
      break
    }
    case 'requirement.ask':
      at(item, 'definition')
      item.clarifications = retainedQuestions(ctx, item.version + 1, item.clarifications, [
        c.question,
      ])
      note = '新增 ' + item.clarifications!.at(-1)!.id
      break
    case 'requirement.answer': {
      authorize(member, 'product')
      at(item, 'definition')
      const q = item.clarifications?.find((q) => q.id === c.questionId)
      requireThat(q, '问题不属于此需求')
      requireThat(unresolved(q) === (c.outcome !== 'reopened'), '请先核对问题的当前状态', 409)
      let reply
      if (c.reply) {
        requireThat(c.outcome !== 'reopened', '重新打开问题时不能采纳业务回复。')
        reply = adoptReply(ctx, item, c.reply, {
          outcome: c.outcome,
          note: c.note,
          questionId: q.id,
        })
      }
      q.decisions.push({
        ...(reply ? { reply } : {}),
        actor: by,
        at: store.now(),
        revision: item.version + 1,
        outcome: c.outcome,
        note: c.note,
      })
      note =
        q.id + ' · ' + { answered: '已答复', excluded: '本期不做', reopened: '重新打开' }[c.outcome]
      break
    }
    case 'requirement.confirm':
      authorize(member, 'product')
      at(item, 'definition')
      requireCoordinator(project, item.owner)
      requireThat(
        !openQuestions(item.clarifications).length,
        '仍有待确认问题，请先答复或说明本期排除原因',
        409,
      )
      item.stage = 'design'
      note = '确认范围与验收标准'
      break
    case 'design.verify': {
      authorize(member, 'product', 'developer', 'reviewer')
      at(item, 'design')
      const design = item.designs.at(-1)
      requireThat(
        design && design.revision === c.designRevision && !design.submittedPlan,
        '请打开尚未送审的最新方案',
        409,
      )
      requireThat(!design.verification, '当前版本已有验证记录，请修订后重新验证', 409)
      const pages = design.screens?.length ?? 0
      requireThat(pages, '本版方案没有页面原型')
      const { report, verdict, notes } = c
      const keys = new Set(report.issues.map((i) => [i.index, i.width, i.mode].join('-')))
      requireThat(
        report.checked === numberOfChecks(pages) &&
          report.issues.every((i) => i.index < pages) &&
          report.issues.length === keys.size,
        '布局报告与原型页面不匹配',
      )
      requireThat(
        verdict === 'changes' || completeWalkthrough(pages, report),
        '通过前请完成布局检查、主流程和错误重试',
      )
      design.verification = { actor: by, at: store.now(), verdict, report, notes }
      note =
        'v' + design.revision + (verdict === 'pass' ? ' 原型验证通过 · ' : ' 原型需修改 · ') + notes
      break
    }
    case 'proposal.adopt':
    case 'design.save': {
      authorize(member, 'product', 'developer')
      at(item, 'design')
      requireThat(item.designs.length < 100, '方案历史已达上限，请拆分新需求')
      const revision = item.designs.length + 1
      let sourceRun: string | undefined
      if (c.type === 'proposal.adopt') {
        const run = store.get(project.id, 'run', c.run)
        requireThat(
          run.requirement === item.id &&
            run.revision === item.version &&
            run.status === 'succeeded' &&
            run.role === 'planner' &&
            run.sequence?.track === 'proposal' &&
            run.sequence.previous.length === 2 &&
            run.result?.plan,
          '该协作计划不属于当前需求版本，请核对后重新生成',
          409,
        )
        sourceRun = run.id
        const message = planTasks(ctx, item, {
          type: 'task.import',
          id: item.id,
          version: item.version,
          owner: c.owner,
          owners: c.owners,
          items: run.result.plan,
        })
        store.event(project.id, by, {
          type: 'task.import',
          subject: run.id,
          requirement: item.id,
          note: message,
        })
      }
      item.designs.push({ ...c.value, revision, author: by, at: store.now(), sourceRun })
      note = 'v' + revision + (sourceRun ? ' · ' + sourceRun : '')
      break
    }
    case 'task.save':
    case 'task.remove':
    case 'task.import':
      authorize(member, 'developer', 'product')
      note = planTasks(ctx, item, c)
      break
    case 'task.reassign': {
      at(item, 'development')
      authorize(member, 'developer', 'product')
      const task = taskById(item, c.taskId)
      requireThat(task.status !== 'done', '已完成的任务不能改派')
      requireThat(task.owner !== c.owner, '请选择其他成员')
      validateOwner(ctx, c.owner, task.role)
      note = task.id + ' · ' + task.owner + ' → ' + c.owner + ' · ' + c.reason
      task.owner = c.owner
      break
    }
    case 'task.move': {
      at(item, 'development')
      const task = taskById(item, c.taskId)
      authorize(member, ...taskPermissions(task.role))
      requireThat(task.status !== c.status, '任务状态没有变化')
      if (c.status === 'todo') {
        const rework = resetTasks(item, [task.id])
        item.lastManualRework = { actor: by, at: store.now(), rework }
        note = reworkNote(rework)
      } else {
        requireThat(task.status !== 'done', '请先重开已完成任务')
        ready(item, task)
        if (c.status === 'done') {
          requireThat(c.evidence, '请记录任务完成证据')
          return finishTask(ctx, item, task, c.evidence)
        }
        task.status = c.status
        note = task.id + ' · ' + task.title + (c.evidence ? ' · ' + c.evidence : '')
      }
      break
    }
    case 'review.submit': {
      at(item, 'design', 'development')
      if (item.stage === 'design') {
        authorize(member, 'product', 'developer')
        requireThat(!c.build, '方案评审无需构建记录')
        const latest = item.designs.at(-1)
        requireThat(latest, '请先保存方案和验证记录')
        requireThat(!latest.submittedPlan, '方案已被退回，请保存修订版本')
        requireThat(!project.requirePrototype || latest.screens?.length, '此项目要求附上页面原型')
        requireThat(
          !latest.screens?.length || latest.verification?.verdict === 'pass',
          '请先完成本版原型验证',
          409,
        )
        requireThat(item.tasks.length > 0, '请先拆解任务')
        validateGraph(item)
        for (const task of item.tasks) validateOwner(ctx, task.owner, task.role)
        latest.submittedPlan = structuredClone(item.tasks)
        item.stage = 'review'
        note = '提交方案 v' + latest.revision
      } else {
        authorize(member, 'developer')
        requireThat(
          item.tasks.length && item.tasks.every((t) => t.status === 'done' && t.evidence),
          '仍有未完成或缺少证据的任务',
        )
        requireThat(c.evidence, '请提供变更、提交或合并请求的证据')
        bindBuild(store, project, item, c.build)
        item.evidence = c.evidence
        delete item.checks
        delete item.lastManualRework
        item.stage = 'codeReview'
        note = c.evidence
      }
      item.submittedBy = by
      item.submittedRevision = item.version + 1
      break
    }
    case 'review.open':
    case 'review.respond':
      note = recordFinding(ctx, item, c)
      break
    case 'review.check': {
      authorize(member, 'reviewer')
      at(item, 'acceptance')
      if (project.separateReviews)
        requireThat(
          !reviewConflict(item, by.id),
          '请由未参与本轮送审或交付的其他成员记录实测结果',
          403,
        )
      requireThat(
        item.submittedRevision && item.criteria[c.criterion],
        '请选择本次送审范围内的验收标准',
      )
      const { criterion, verdict, evidence } = c
      const checks = (item.checks ??= [])
      checks.push({
        criterion,
        verdict,
        evidence,
        revision: item.submittedRevision,
        actor: by,
        at: store.now(),
      })
      note =
        '标准 ' +
        (criterion + 1) +
        ' · ' +
        { passed: '通过', failed: '未通过', blocked: '阻塞' }[verdict]
      break
    }
    case 'review.decide': {
      authorize(member, 'reviewer')
      const stage = item.stage
      requireThat(
        stage === 'review' || stage === 'codeReview' || stage === 'acceptance',
        '当前没有待评审或验收的工作',
        409,
      )
      if (project.separateReviews && c.outcome === 'approve') {
        requireThat(!reviewConflict(item, by.id), '请由未参与本轮送审或交付的其他成员审批', 403)
      }
      if (c.outcome === 'approve') {
        const unresolved = pendingFindings(item).length
        requireThat(
          !unresolved,
          '还有 ' + unresolved + ' 项评审问题待核对，请逐项解决或退回修改',
          409,
        )
      }
      if (stage === 'acceptance' && c.outcome === 'approve') {
        const { complete, passed, total } = acceptanceProgress(item)
        requireThat(complete, '请逐条验收并全部通过，目前已通过 ' + passed + ' / ' + total, 409)
      }
      const change = c.outcome === 'return' && stage !== 'review'
      requireThat(
        change ? c.reopened?.length : !c.reopened?.length,
        change ? '请选择至少一项要重开的任务' : '当前结论无需重开任务',
      )
      const linkedTasks = stage === 'acceptance' ? linkedTaskCheckpoints(item) : undefined
      const rework = change ? resetTasks(item, c.reopened!) : undefined
      item.decisions.push({
        stage,
        actor: by,
        at: store.now(),
        outcome: c.outcome,
        reason: c.reason,
        revision: item.submittedRevision ?? item.version,
        designRevision: item.designs.length,
        evidence: item.evidence,
        build: item.build,
        acceptance:
          stage === 'acceptance'
            ? { criteria: item.criteria, checks: item.checks ?? [], linkedTasks }
            : undefined,
        reopened: rework?.prior.map((t) => t.id),
        rework,
      })
      delete item.checks
      if (c.outcome === 'return') {
        item.stage = stage === 'review' ? 'design' : 'development'
        delete item.evidence
        delete item.build
      } else
        item.stage =
          stage === 'review' ? 'development' : stage === 'codeReview' ? 'acceptance' : 'release'
      note = (c.outcome === 'return' ? '退回 · ' : '通过 · ') + c.reason
      if (rework) note += ' · ' + reworkNote(rework)
    }
  }
  return update(ctx, item, c.type, note)
}
