import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import {
  compareTickets,
  historyLimit,
  ticketInput,
  ticketKey,
  ticketText,
  ticketHistoryQuery,
  type PreviousTicket,
  type TicketCommit,
  type TicketHistory,
  type TicketPreview,
  type TicketRow,
} from '../../packages/contracts/ticket-imports.ts'
import { actor, type Context } from './context.ts'
import { authorize, digest } from './config.ts'
import { conflict } from './errors.ts'

// A restart invalidates uncommitted previews. Committed responses live in requests.
const reviewKey = randomBytes(32)
const inboxId = (project: string, row: TicketRow) =>
  digest(JSON.stringify([project, 'csv', ticketKey(row)]))

function previous(ctx: Context, item: TicketRow): PreviousTicket | undefined {
  const p = ctx.project.id
  const entry = ctx.store.find(p, 'intake', inboxId(p, item))
  if (!entry) return
  const meta = entry.imported
  if (
    entry.source !== 'csv' ||
    !meta ||
    entry.externalId !== ticketKey(item) ||
    ticketKey(meta) !== entry.externalId
  )
    conflict('历史工单的来源记录不完整，请联系管理员核对。')
  // The inbox text is immutable. Retain the title boundary so body-only tickets stay distinct.
  const { line, system, ticket, title, opened } = meta
  const body = title ? entry.text.slice(title.length + 1) || undefined : entry.text
  const row = {
    line,
    system,
    ticket,
    title,
    body,
    author: meta.hasAuthor ? entry.author : undefined,
    opened,
  }
  if (ticketText(row) !== entry.text) conflict('历史工单的原文已变化，请联系管理员核对。')
  const { version, state, requirement } = entry
  return { row, version, state, ...(requirement ? { requirement } : {}) }
}
function review(ctx: Context, rows: TicketRow[]): TicketPreview {
  const result = compareTickets(rows, (row) => previous(ctx, row))
  if (result.conflicts || !result.added) return result
  const { member, project } = ctx
  const token = createHmac('sha256', reviewKey)
    .update(JSON.stringify([project.id, member.id, [...member.roles].sort(), rows, result]))
    .digest('hex')
  return { ...result, token }
}
export function previewTickets(ctx: Context, raw: unknown) {
  authorize(ctx.member, 'product')
  return review(ctx, ticketInput.parse(raw).rows)
}

// Called in the same write transaction as idempotency reservation and audit.
export function commitTickets(ctx: Context, command: TicketCommit) {
  const { store, project, member } = ctx
  authorize(member, 'product')
  const { rows, token } = command
  const current = review(ctx, rows)
  if (
    !current.token ||
    !timingSafeEqual(Buffer.from(current.token, 'hex'), Buffer.from(token, 'hex'))
  )
    conflict('预览已失效，请返回映射并重新预览。')
  const p = project.id
  const { added, skipped } = current
  const fresh = rows.filter((_, i) => current.items[i]!.status === 'add')
  const entries = fresh.map((row) => inboxId(p, row))
  const batch = store.insert(p, 'ticketImport', { by: actor(member), added, skipped, entries })
  for (const [i, row] of fresh.entries()) {
    const { line, system, ticket, title, opened, author } = row
    // Never route historical labels through verified ingress, bot, or reply-address handling.
    const item = store.insert(
      p,
      'intake',
      {
        source: 'csv',
        externalId: ticketKey(row),
        origin: system + ' · ' + ticket,
        text: ticketText(row),
        author: author ?? '未记录',
        state: 'pending',
        imported: { batch: batch.id, line, system, ticket, title, opened, hasAuthor: !!author },
      },
      entries[i]!,
    )
    store.event(p, member, {
      type: 'import.item',
      subject: item.id,
      note: batch.id + ' · CSV 第 ' + line + ' 行',
    })
  }
  store.event(p, member, {
    type: 'import.complete',
    subject: batch.id,
    note: '导入 ' + added + ' 条 · 跳过 ' + skipped + ' 条',
  })
  return { id: batch.id }
}
export function ticketImports(ctx: Context, raw: unknown): TicketHistory {
  const { store, member, project } = ctx
  authorize(member, 'product')
  const { offset } = ticketHistoryQuery.parse(raw)
  const items = store
    .list(project.id, 'ticketImport', { limit: historyLimit, offset })
    .map(({ id, createdAt, by, added, skipped }) => ({ id, createdAt, by, added, skipped }))
  return { items, offset, total: store.count(project.id, 'ticketImport') }
}
