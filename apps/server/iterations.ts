import { maxIterationScope, maxOpenIterations } from '../../packages/contracts/iteration-limits.ts'
import type { Iteration } from '../../packages/contracts/iterations.ts'
import type { IterationCommand } from '../../packages/contracts/commands.ts'
import { actor, type Context, requireNotWithdrawn } from './context.ts'
import { authorize } from './config.ts'
import { requireThat, conflict } from './errors.ts'
import { changeCapacity } from './workload.ts'
import { openReport, openPlans } from './iteration-views.ts'

type Revision = { id: string; version: number }
const identity = ({ id, version }: Revision) => ({ id, version })
const keyOf = (text: string) => text.normalize('NFKC').trim().toLowerCase()
const describe = (record: Pick<Iteration, 'name' | 'start' | 'end' | 'goal'>) =>
  record.name + ' · ' + record.start + ' 至 ' + record.end + ' · ' + record.goal

function checkName(ctx: Context, name: string, except?: string) {
  const plans = openPlans(ctx)
  if (plans.some((plan) => plan.id !== except && keyOf(plan.name) === keyOf(name)))
    conflict('已有同名未结项迭代，请更换名称')
  if (!except) requireThat(plans.length < maxOpenIterations, '请先结项，未结项迭代已达上限')
}
function loadOpen(ctx: Context, ref: Revision) {
  const plan = ctx.store.get(ctx.project.id, 'iteration', ref.id, ref.version)
  requireThat(plan.status === 'open', '已结项的迭代不能修改', 409)
  return plan
}
function ensureRoom(plan: Iteration, extra: number) {
  requireThat(
    plan.items.length + extra <= maxIterationScope,
    '迭代剩余空间不足，请重新核对范围',
    409,
  )
}
function appendTo(
  ctx: Context,
  source: Iteration,
  destination: 'backlog' | Revision,
  items: string[],
  today: string,
  closing: boolean,
) {
  if (destination === 'backlog') return
  requireThat(destination.id !== source.id, '请选择其他迭代')
  const plan = loadOpen(ctx, destination)
  requireThat(plan.end >= today, '目标迭代已经过期', 409)
  if (closing) requireThat(plan.end > source.end, '请选择结束日更晚的迭代')
  ensureRoom(plan, items.length)
  const current = new Set(plan.items)
  requireThat(!items.some((id) => current.has(id)), '需求已在目标迭代', 409)
  const target = ctx.store.save(ctx.project.id, 'iteration', {
    ...plan,
    items: [...plan.items, ...items],
  })
  ctx.store.event(ctx.project.id, ctx.member, {
    type: 'iteration.receive',
    subject: target.id,
    note: source.name + ' → ' + target.name + ' · ' + items.length + ' 项',
  })
  return { id: target.id, name: target.name }
}
function recordMove(
  ctx: Context,
  plan: Iteration,
  requirement: string,
  target: string | undefined,
  reason: string,
) {
  ctx.store.event(ctx.project.id, ctx.member, {
    type: 'iteration.move',
    subject: plan.id,
    requirement,
    note: plan.name + ' → ' + (target ?? '待排期') + ' · ' + reason,
  })
}

// The shared command transaction includes the request replay entry, both plans and every audit record.
export function iterationCommand(ctx: Context, c: IterationCommand) {
  const {
    project: { id: p },
    member,
    store,
  } = ctx
  authorize(member, 'product')
  if (c.type === 'iteration.create') {
    checkName(ctx, c.value.name)
    const saved = store.insert(p, 'iteration', { ...c.value, status: 'open', items: [] })
    store.event(p, member, { type: c.type, subject: saved.id, note: describe(saved) })
    return identity(saved)
  }
  const plan = loadOpen(ctx, c)
  switch (c.type) {
    case 'iteration.capacity':
      return changeCapacity(ctx, plan, c)
    case 'iteration.update': {
      checkName(ctx, c.value.name, plan.id)
      const saved = store.save(p, 'iteration', { ...plan, ...c.value })
      store.event(p, member, {
        type: c.type,
        subject: plan.id,
        note: describe(plan) + ' → ' + describe(saved),
      })
      return identity(saved)
    }
    case 'iteration.add': {
      requireThat(plan.end >= store.now().slice(0, 10), '已过结束日期，请先调整排期', 409)
      ensureRoom(plan, c.items.length)
      const assigned = new Set(openPlans(ctx).flatMap((s) => s.items))
      for (const ref of c.items) {
        const item = store.get(p, 'requirement', ref.id, ref.version)
        requireNotWithdrawn(item)
        requireThat(item.stage !== 'done', '已交付需求不再参与排期', 409)
        if (assigned.has(ref.id)) conflict('所选需求已经排期，请刷新后核对')
        assigned.add(ref.id)
      }
      const saved = store.save(p, 'iteration', {
        ...plan,
        items: [...plan.items, ...c.items.map((i) => i.id)],
      })
      for (const item of c.items)
        store.event(p, member, {
          type: c.type,
          subject: plan.id,
          requirement: item.id,
          note: '排入「' + plan.name + '」 · ' + plan.start + ' 至 ' + plan.end,
        })
      return identity(saved)
    }
    case 'iteration.move': {
      requireThat(plan.items.includes(c.item.id), '需求已不在当前迭代', 409)
      const item = store.get(p, 'requirement', c.item.id, c.item.version)
      requireNotWithdrawn(item)
      requireThat(item.stage !== 'done', '已交付需求保留在原迭代', 409)
      const target = appendTo(ctx, plan, c.destination, [item.id], store.now().slice(0, 10), false)
      const saved = store.save(p, 'iteration', {
        ...plan,
        items: plan.items.filter((id) => id !== item.id),
      })
      recordMove(ctx, plan, item.id, target?.name, c.reason)
      return identity(saved)
    }
    case 'iteration.close': {
      const { report, team } = openReport(ctx, plan)
      const at = store.now()
      if (report.snapshot !== c.snapshot || report.today !== at.slice(0, 10))
        conflict('交付进展已变化，请重新核对后结项')
      const pending = report.rows.filter((row) => row.stage !== 'done').map((row) => row.id)
      requireThat(pending.length > 0 ? !!c.destination : !c.destination, '请按实际未完成项选择去向')
      const target = c.destination
        ? appendTo(ctx, plan, c.destination, pending, report.today, true)
        : undefined
      store.insert(
        p,
        'iterationWorkload',
        { status: 'closed', members: team.members, entries: team.entries },
        plan.id,
      )
      const saved = store.save(p, 'iteration', {
        ...plan,
        status: 'closed',
        workload: team.summary,
        rows: report.rows,
        closed: { at, by: actor(member), reason: c.reason, destination: target },
      })
      for (const id of pending) recordMove(ctx, plan, id, target?.name, c.reason)
      store.event(p, member, {
        type: c.type,
        subject: plan.id,
        note:
          plan.name +
          ' · 交付 ' +
          report.plan.delivered +
          ' / ' +
          plan.items.length +
          ' 项 · ' +
          c.reason,
      })
      return identity(saved)
    }
  }
}
