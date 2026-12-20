import type { ReleaseCommand } from '../../packages/contracts/commands.ts'
import { allowed, type Release } from '../../packages/contracts/model.ts'
import type { BusinessReview } from '../../packages/contracts/views.ts'
import { businessIssue, independentHttp, pathBusinessIssue, type Project } from './config.ts'
import { actor, type Context } from './context.ts'
import { requireThat } from './errors.ts'
import { targetRevision, pathMatches } from './promotions.ts'
import { resourceRevision } from './probes.ts'

// Preserve the exact approved target. Extra evidence applies to one successful deployment only.
function legacy(project: Project, release: Release) {
  const receipt = release.attempts.at(-1)
  if (
    release.businessPolicy ||
    release.state !== 'observing' ||
    !release.production ||
    release.delivery !== 'webhook' ||
    receipt?.action !== 'deploy' ||
    receipt.state !== 'succeeded' ||
    !receipt.receivedAt ||
    receipt.receivedBy?.id !== 'pipeline'
  )
    return
  const target = project.environments.find((e) => e.id === release.environment)
  if (
    !target?.production ||
    target.delivery !== 'webhook' ||
    !businessIssue(project, target) ||
    targetRevision(project, target) !== release.targetRevision ||
    !pathMatches(project, release) ||
    JSON.stringify(target.checks) !== JSON.stringify(release.checks)
  )
    return
  for (const id of project.promotionPath ?? []) {
    if (id === target.id) continue
    const other = project.environments.find((e) => e.id === id)
    if (!other || businessIssue(project, other)) return
  }
  const choices = project.resources.flatMap((r) =>
    r.type === 'http' &&
    r.environment === target.id &&
    !target.checks.includes(r.id) &&
    r.acceptance &&
    independentHttp(project, r)
      ? [{ resource: r.id, resourceRevision: resourceRevision(r), kind: r.acceptance.kind }]
      : [],
  )
  return { receipt, choices }
}

function independent(release: Release, reviewer: string) {
  return reviewer !== release.createdBy.id && reviewer !== release.attempts.at(-1)?.actor.id
}

export function supplementReview(
  { project, member }: Context,
  release: Release,
): BusinessReview | undefined {
  if (release.supplement) return
  const source = legacy(project, release)
  if (!source) return
  const canApprove = allowed(member, 'reviewer') && independent(release, member.id)
  return {
    canApprove,
    configured: source.choices.length > 0,
    choices: canApprove ? source.choices : [],
  }
}

export function approveSupplement(
  ctx: Context,
  release: Release,
  command: Extract<ReleaseCommand, { type: 'release.supplement' }>,
): NonNullable<Release['supplement']> {
  const review = supplementReview(ctx, release)
  requireThat(review, '仅限尚未补充检查的历史生产计划', 409)
  requireThat(review.canApprove, '请由原申请人和下发人之外的评审员批准', 403)
  const choice = review.choices.find((row) => row.resource === command.resource)
  const receipt = release.attempts.at(-1)!
  const approvedAt = ctx.store.now()
  requireThat(
    receipt.id === command.attempt && Date.parse(receipt.receivedAt!) <= Date.parse(approvedAt),
    '部署尝试或回执时间不符，请重新核对',
    409,
  )
  requireThat(
    choice && choice.resourceRevision === command.resourceRevision,
    '无法匹配同环境的业务检查及资源指纹，请刷新并核对',
    409,
  )
  return {
    ...choice,
    attempt: receipt.id,
    approvedAt,
    approvedBy: actor(ctx.member),
    reason: command.reason,
  }
}

export function observationBusinessIssue(project: Project, release: Release, now: number) {
  const extra = release.supplement
  if (!extra) {
    if (legacy(project, release))
      return '缺少独立业务检查。请先批准补充验收，再重新检查全部观察项。'
    return pathBusinessIssue(project, release.environment)
  }
  const source = legacy(project, release)
  if (
    !source ||
    extra.attempt !== source.receipt.id ||
    !independent(release, extra.approvedBy.id) ||
    !(
      Date.parse(extra.approvedAt) >= Date.parse(source.receipt.receivedAt!) &&
      Date.parse(extra.approvedAt) <= now
    ) ||
    !source.choices.some(
      (c) =>
        c.resource === extra.resource &&
        c.resourceRevision === extra.resourceRevision &&
        c.kind === extra.kind,
    )
  )
    return '补充检查、部署目标或审批记录不符，请核对原配置。'
}
