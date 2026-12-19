import { allowed } from '../../packages/contracts/model.ts'
import type { IncidentCommand } from '../../packages/contracts/commands.ts'
import {
  updateLimit,
  type IncidentSnapshot,
  type IncidentBook,
} from '../../packages/contracts/incident-review.ts'
import { actor, existingMember, type Context } from './context.ts'
import { authorize } from './config.ts'
import { requireThat } from './errors.ts'

type RecordCommand = Extract<IncidentCommand, { type: 'incident.log' | 'incident.handover' }>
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

// The incident revision protects every related write including a concurrent automatic recovery.
export function incidentRecord({ store, project, member }: Context, c: RecordCommand) {
  authorize(member, 'operator')
  const p = project.id
  const item = store.get(p, 'incident', c.id, c.version)
  const record = store.find(p, 'incidentBook', item.id)
  const data: Pick<IncidentBook, 'updates' | 'actions' | 'reviews'> = record ?? {
    updates: [],
    actions: [],
    reviews: [],
  }
  const at = store.now()
  let note: string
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
  if (record) store.save(p, 'incidentBook', record)
  else store.insert(p, 'incidentBook', data, item.id)
  const saved = store.save(p, 'incident', item)
  store.event(p, member, { type: c.type, subject: item.id, requirement: item.requirement, note })
  return { id: item.id, requirement: item.requirement, version: saved.version }
}
