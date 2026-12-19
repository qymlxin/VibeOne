import { z } from 'zod'
import type { WithdrawalCommand } from '../../packages/contracts/commands.ts'
import type { Release, Requirement } from '../../packages/contracts/model.ts'
import type { WithdrawalLock } from '../../packages/contracts/views.ts'
import { authorize } from './config.ts'
import { actor, hasActiveRun, requireNotWithdrawn, type Context, update } from './context.ts'
import { conflict, requireThat } from './errors.ts'
import { activeIteration } from './iteration-views.ts'

const locks: Record<WithdrawalLock, string> = {
  dispatch: '已有发布下发记录，请走回执或回滚流程',
  release: '请先由评审人退回开发，再撤回需求',
  run: '请先结束或取消仍在进行的 AI 执行',
  feedback: '业务反馈正在发送或结果未明，请先核对回告',
}

// A cancelled pending webhook has never been handed to the network. Confirm the
// exact pre-send record and its matching audit entry before allowing rework to proceed.
const unsent = z.strictObject({
  id: z.uuid(),
  action: z.literal('deploy'),
  state: z.literal('cancelled'),
  at: z.iso.datetime(),
  cancelledAt: z.iso.datetime(),
  actor: z.strictObject({ id: z.string().min(1), name: z.string().min(1) }),
})
function cancelledBeforeSend({ store, project }: Context, id: string, release: Release) {
  if (
    release.delivery !== 'webhook' ||
    release.state !== 'rejected' ||
    release.attempts.length !== 1 ||
    release.previous !== undefined ||
    release.observed !== undefined ||
    release.observations !== undefined ||
    release.supplement !== undefined ||
    release.rollbackReason !== undefined ||
    release.rollbackBy !== undefined
  )
    return false
  const result = unsent.safeParse(release.attempts[0])
  if (!result.success) return false
  const attempt = result.data
  if (Date.parse(attempt.cancelledAt) < Date.parse(attempt.at)) return false
  const history = store.db
    .prepare(
      "SELECT at,type,json_extract(actor,'$.id') actor FROM audit WHERE project=? AND requirement=? AND subject=? LIMIT 2",
    )
    .all(project.id, id, attempt.id)
  const entry = history[0]
  return (
    history.length === 1 &&
    entry?.type === 'release.cancelled' &&
    entry.actor === 'pipeline' &&
    Date.parse(String(entry.at)) >= Date.parse(attempt.cancelledAt)
  )
}

export function withdrawalLock(ctx: Context, item: Requirement): WithdrawalLock | undefined {
  // A prior deployment remains historical even after rework changes the live stage.
  if (
    item.stage === 'observation' ||
    item.releases.some((r) => r.attempts.length > 0 && !cancelledBeforeSend(ctx, item.id, r))
  )
    return 'dispatch'
  if (item.stage === 'release' || item.releases.some((r) => r.state !== 'rejected'))
    return 'release'
  if (hasActiveRun(ctx, item.id)) return 'run'
  if (
    ctx.store.db
      .prepare(
        "SELECT 1 FROM records WHERE project=? AND kind='feedback' AND requirement=? AND status IN ('unknown','sending') LIMIT 1",
      )
      .get(ctx.project.id, item.id)
  )
    return 'feedback'
}

// Scheduling changes do not increment the requirement revision. Compare the
// independently observed open plan before editing either side of the handoff.
function detach(ctx: Context, input: Extract<WithdrawalCommand, { type: 'requirement.withdraw' }>) {
  const { store, project, member } = ctx
  const current = activeIteration(ctx, input.id)
  if (current?.id !== input.iteration?.id || current?.version !== input.iteration?.version)
    conflict('迭代范围已变化，请重新核对')
  if (!current) return
  const plan = store.get(project.id, 'iteration', current.id, current.version)
  requireThat(
    plan.status === 'open' && plan.items.includes(input.id),
    '迭代范围已变化，请重新核对',
    409,
  )
  store.save(project.id, 'iteration', {
    ...plan,
    items: plan.items.filter((id) => id !== input.id),
  })
  store.event(project.id, member, {
    type: 'iteration.withdraw',
    subject: plan.id,
    requirement: input.id,
    note: plan.name + ' · 移出已撤回需求',
  })
  return { id: plan.id, name: plan.name }
}

export function changeWithdrawal(ctx: Context, input: WithdrawalCommand) {
  const { project, store, member } = ctx
  authorize(member, 'product')
  const item = store.get(project.id, 'requirement', input.id, input.version)
  requireThat(item.stage !== 'done', '已交付需求保留交付记录，不能撤回或恢复', 409)
  const lock = withdrawalLock(ctx, item)
  if (lock) conflict(locks[lock])
  if (input.type === 'requirement.withdraw') {
    requireNotWithdrawn(item)
    const iteration = detach(ctx, input)
    item.status = 'withdrawn'
    item.withdrawal = { at: store.now(), actor: actor(member), reason: input.reason, iteration }
  } else {
    requireThat(item.status === 'withdrawn' && item.withdrawal, '只有已撤回的需求可以恢复', 409)
    requireThat(!activeIteration(ctx, input.id), '需求已有排期，请核对迭代范围', 409)
    delete item.status
    delete item.withdrawal
  }
  const plan = item.withdrawal?.iteration
  const scope = plan ? ' · ' + plan.name + ' (' + plan.id + ')' : ''
  return update(
    ctx,
    item,
    input.type,
    'v' + item.version + ' · ' + item.stage + scope + ' · ' + input.reason,
  )
}
