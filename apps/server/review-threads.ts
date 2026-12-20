import type { WorkCommand } from '../../packages/contracts/commands.ts'
import { reviewConflict, type Requirement } from '../../packages/contracts/model.ts'
import {
  findingHistoryLimit,
  findingLimit,
  findingOpen,
  reviewTargets,
} from '../../packages/contracts/review-threads.ts'
import { authorize } from './config.ts'
import { actor, type Context } from './context.ts'
import { requireThat } from './errors.ts'

// The caller checks the requirement version and active lease in the same write transaction.
export function recordFinding(
  ctx: Context,
  item: Requirement,
  c: Extract<WorkCommand, { type: 'review.open' | 'review.respond' }>,
) {
  const { stage, submittedRevision } = item
  requireThat(
    (stage === 'review' || stage === 'codeReview') && submittedRevision,
    '仅可在方案或代码评审期间跟进问题',
    409,
  )
  const { member, store, project } = ctx
  if (c.type === 'review.open' || c.action !== 'reply') {
    authorize(member, 'reviewer')
    if (project.separateReviews)
      requireThat(!reviewConflict(item, member.id), '请由独立评审人核对问题', 403)
  } else authorize(member, 'developer', 'product', 'operator', 'reviewer')
  const findings = (item.findings ??= [])
  const record = {
    actor: actor(member),
    at: store.now(),
    revision: item.version + 1,
    submittedRevision,
    note: c.note,
  }
  if (c.type === 'review.open') {
    const target = reviewTargets(item).find((t) => t.value === c.anchor)
    requireThat(target, '请选择本次送审内容中的问题位置')
    requireThat(
      findings.filter((f) => f.stage === stage).length < findingLimit,
      '本类评审问题已达上限，请拆分需求',
      409,
    )
    requireThat(
      !findings.some(
        (f) =>
          f.stage === stage &&
          findingOpen(f) &&
          f.submittedRevision === submittedRevision &&
          f.anchor === c.anchor &&
          f.note === c.note,
      ),
      '该问题已在跟进',
      409,
    )
    const id = 'R-' + (findings.length + 1)
    findings.push({
      ...record,
      id,
      stage,
      designRevision: item.designs.at(-1)!.revision,
      anchor: target.value,
      label: target.label,
      events: [],
    })
    return id + ' · 提出问题 · 送审 #' + submittedRevision
  }
  const finding = findings.find((f) => f.id === c.finding)
  requireThat(finding && finding.stage === stage, '问题不属于当前评审')
  requireThat(findingOpen(finding) === (c.action !== 'reopen'), '请核对问题的当前状态', 409)
  const limit = findingHistoryLimit - (c.action === 'resolve' ? 0 : 1)
  requireThat(finding.events.length < limit, '跟进已达上限，请核对现有记录', 409)
  finding.events.push({ ...record, action: c.action })
  const verb = { reply: '回复', resolve: '解决', reopen: '重开' }[c.action]
  return finding.id + ' · ' + verb + ' · 送审 #' + submittedRevision
}
