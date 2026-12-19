import { allowed, coordinator } from '../../packages/contracts/model.ts'
import type { IncidentCommand } from '../../packages/contracts/commands.ts'
import {
  updateLimit,
  actionLimit,
  reviewLimit,
  historyLimit,
  type IncidentSnapshot,
  type IncidentBook,
} from '../../packages/contracts/incident-review.ts'
import { actor, existingMember, type Context } from './context.ts'
import { authorize } from './config.ts'
import { requireThat, forbidden } from './errors.ts'

type RecordCommand = Extract<
  IncidentCommand,
  { type: 'incident.log' | 'incident.handover' | 'incident.review' | 'incident.action' }
>
export function incidentSnapshot({ store, project }: Context, id: string): IncidentSnapshot {
  const incident = store.get(project.id, 'incident', id)
  const record = store.find(project.id, 'incidentBook', id)
  return {
    incident,
    updates: record?.updates ?? [],
    actions: record?.actions ?? [],
    reviews: record?.reviews ?? [],
  }
}

type State = Pick<IncidentBook, 'updates' | 'actions' | 'reviews'>
type ReviewCommand = Extract<RecordCommand, { type: 'incident.review' }>
type ActionCommand = Extract<RecordCommand, { type: 'incident.action' }>
function assign({ project }: Context, input: { owner: string; due: string }, at: string) {
  requireThat(input.due >= at.slice(0, 10), '截止日期不能早于今天（UTC）')
  const member = existingMember(project, input.owner)
  requireThat(coordinator(member), '请选择有项目工作权限的负责人')
  return { owner: actor(member), due: input.due }
}
function publish(ctx: Context, data: State, c: ReviewCommand, at: string) {
  const { reviews, actions } = data
  const revision = reviews.length + 1
  requireThat(revision <= reviewLimit, '复盘版本已达上限', 409)
  requireThat(Boolean(c.reason) === revision > 1, '首次复盘无需修订理由，后续修订必须说明理由')
  requireThat(actions.length + c.actions.length <= actionLimit, '整改事项已达上限')
  const added: string[] = []
  for (const value of c.actions) {
    const initial = assign(ctx, value, at)
    const id = 'A-' + (actions.length + 1)
    actions.push({ id, title: value.title, initial, ...initial, status: 'open', history: [] })
    added.push(id)
  }
  requireThat(
    Boolean(c.noAction) === (actions.length === 0),
    '仅在没有整改事项时填写无需整改的理由',
  )
  if (c.causeStatus === 'investigating') {
    requireThat(revision < reviewLimit, '最后一次修订请先确认原因')
    requireThat(
      actions.some((a) => a.status === 'open'),
      '原因待查时必须保留待处理的排查任务',
    )
  }
  const { impact, causeStatus, cause, recovery, noAction, reason } = c
  reviews.push({
    actor: actor(ctx.member),
    at,
    revision,
    impact,
    causeStatus,
    cause,
    recovery,
    added,
    noAction,
    reason,
  })
  return (
    (revision === 1 ? '发布复盘' : '修订复盘') +
    ' v' +
    revision +
    ' · 新增 ' +
    added.length +
    ' 项整改'
  )
}
// Check ownership again on a receipt replay, even if the action has since been closed.
export function authorizeAction({ store, project, member }: Context, c: ActionCommand) {
  if (c.change.kind !== 'report') return authorize(member, 'operator')
  const data = store.find(project.id, 'incidentBook', c.id)
  const target = data?.actions.find((a) => a.id === c.action)
  if (!coordinator(member) || target?.owner.id !== member.id) forbidden()
}
function changeAction(ctx: Context, data: State, c: ActionCommand, at: string) {
  const a = data.actions.find((a) => a.id === c.action)
  requireThat(a, '未找到该整改事项', 404)
  const { change } = c
  const { kind } = change
  const close = kind === 'verify' || kind === 'waive'
  requireThat(
    a.history.length < historyLimit - (close ? 0 : 1),
    '整改记录已达上限或仅剩一次结项记录',
    409,
  )
  requireThat((kind === 'reopen') === (a.status !== 'open'), '整改状态已变化，请核对后操作', 409)
  if (close && data.reviews.at(-1)?.causeStatus === 'investigating') {
    requireThat(
      data.actions.some((other) => other !== a && other.status === 'open'),
      '原因待查，请先修订复盘或新增排查任务',
      409,
    )
  }
  const entry = { actor: actor(ctx.member), at, note: c.note }
  if (change.kind === 'assign') {
    const next = assign(ctx, change, at)
    requireThat(next.owner.id !== a.owner.id || next.due !== a.due, '请更改负责人或截止日')
    Object.assign(a, next)
    a.history.push({ ...entry, kind: 'assign', ...next })
  } else {
    if (kind === 'reopen') a.status = 'open'
    if (kind === 'waive') a.status = 'waived'
    if (kind === 'verify') a.status = 'verified'
    a.history.push({ ...entry, kind: change.kind })
  }
  return (
    a.id +
    ' · ' +
    (
      {
        assign: '调整分工',
        report: '提交进度',
        verify: '验证通过',
        waive: '不再处理',
        reopen: '重新打开',
      } as const
    )[kind]
  )
}
function summarize({ reviews, actions }: State) {
  const pending = actions.filter((a) => a.status === 'open')
  return {
    revision: reviews.length,
    actions: actions.length,
    pending: pending.length,
    due: pending.map((a) => a.due).sort()[0],
    owners: [...new Set(pending.map((a) => a.owner.id))].sort(),
  }
}

// The incident revision protects every related write including a concurrent automatic recovery.
export function incidentRecord(ctx: Context, c: RecordCommand) {
  const { store, project, member } = ctx
  if (c.type === 'incident.action') authorizeAction(ctx, c)
  else authorize(member, 'operator')
  const p = project.id
  const item = store.get(p, 'incident', c.id, c.version)
  const record = store.find(p, 'incidentBook', item.id)
  const data: State = record ?? {
    updates: [],
    actions: [],
    reviews: [],
  }
  const at = store.now()
  let note: string
  if (c.type === 'incident.review' || c.type === 'incident.action') {
    requireThat(item.status === 'resolved', '请先确认事件已解决', 409)
    note = c.type === 'incident.review' ? publish(ctx, data, c, at) : changeAction(ctx, data, c, at)
    // Legacy resolutions used updatedAt as recovery time. Preserve it across later writes.
    item.resolvedAt ??= item.updatedAt
    item.review = summarize(data)
  } else {
    requireThat(item.status !== 'resolved', '事件已解决，请在复盘中补充信息', 409)
    requireThat(data.updates.length < updateLimit, '处置记录已达上限', 409)
    const entry = { actor: actor(member), at, note: c.note }
    if (c.type === 'incident.log') {
      data.updates.push({ ...entry, kind: c.kind })
      note = '记录进展'
    } else {
      requireThat(item.status === 'acknowledged' && item.acknowledgedBy, '请先认领事件', 409)
      const lead = item.coordinator ?? item.acknowledgedBy
      const target = existingMember(project, c.to)
      requireThat(allowed(target, 'operator') && lead.id !== target.id, '请选择其他在岗运维')
      item.coordinator = actor(target)
      data.updates.push({ ...entry, kind: 'handover', to: item.coordinator })
      note = '交接事件'
    }
    item.logCount = data.updates.length
  }
  if (record) store.save(p, 'incidentBook', record)
  else store.insert(p, 'incidentBook', data, item.id)
  const saved = store.save(p, 'incident', item)
  store.event(p, member, { type: c.type, subject: item.id, requirement: item.requirement, note })
  return { id: item.id, requirement: item.requirement, version: saved.version }
}
