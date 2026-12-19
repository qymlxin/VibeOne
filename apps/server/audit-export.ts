import { event } from '../../packages/plugin-sdk/src/events.ts'
import {
  auditBatch,
  auditQuery,
  type AuditRecord,
  type AuditBatch,
} from '../../packages/contracts/audit.ts'
import { digest } from './config.ts'
import { conflict } from './errors.ts'
import type { Store } from './store.ts'

const columns = "seq,type,subject,at,requirement,json_extract(actor,'$.id') AS actor"
function publicEvent(project: string, row: Record<string, unknown>): AuditRecord {
  const sequence = Number(row.seq)
  return event(
    project,
    project + '-' + sequence,
    String(row.type),
    String(row.subject),
    String(row.at),
    {
      actor: String(row.actor),
      ...(row.requirement ? { requirement: String(row.requirement) } : {}),
      sequence,
    },
  )
}
export function auditAnchor(record: AuditRecord | undefined) {
  return record ? record.data.sequence + '.' + digest(JSON.stringify(record)) : '0'
}
export function exportAudit(store: Store, project: string, query: unknown): AuditBatch {
  const q = auditQuery.parse(query)
  const limit = q.limit ? Number(q.limit) : 500
  const position = (anchor: string) => {
    if (anchor === '0') return
    const seq = Number(anchor.split('.')[0])
    if (!Number.isSafeInteger(seq)) conflict('审计位置无效，请重新核对。')
    const row = store.db
      .prepare('SELECT ' + columns + ' FROM audit WHERE project=? AND seq=?')
      .get(project, seq)
    if (!row) conflict('审计位置已失效，请重新核对项目记录。')
    const found = publicEvent(project, row)
    if (anchor.includes('.') && auditAnchor(found) !== anchor)
      conflict('审计位置已变化，请核对实例与恢复记录。')
    return found
  }
  const after = position(q.after ?? '0')
  const last = () => {
    const row = store.db
      .prepare('SELECT ' + columns + ' FROM audit WHERE project=? ORDER BY seq DESC LIMIT 1')
      .get(project)
    return row ? publicEvent(project, row) : undefined
  }
  const ceiling = q.through !== undefined ? position(q.through) : last()
  const end = ceiling?.data.sequence ?? 0,
    from = after?.data.sequence ?? 0
  if (from > end) conflict('起点不能晚于固定终点。')
  const rows = store.db
    .prepare(
      'SELECT ' +
        columns +
        ' FROM audit WHERE project=? AND seq>? AND seq<=? ORDER BY seq ' +
        (q.tail ? 'DESC' : 'ASC') +
        ' LIMIT ?',
    )
    .all(project, from, end, limit + 1)
  const events = rows.slice(0, limit).map((r) => publicEvent(project, r))
  if (q.tail) events.reverse()
  return auditBatch.parse({
    format: 1,
    project,
    captured: store.now(),
    end,
    through: auditAnchor(ceiling),
    cursor: auditAnchor(events.at(-1) ?? after),
    prior: !!q.tail && rows.length > limit,
    more: !q.tail && rows.length > limit,
    events,
  })
}
