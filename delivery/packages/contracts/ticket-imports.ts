import { z } from 'zod'

export const fileLimit = 256 * 1024
export const rowsLimit = 448 * 1024
export const recordLimit = 200
export const columnLimit = 40
export const historyLimit = 20

const lineNumber = z.int().min(2).max(fileLimit)
const plain = (max: number) =>
  z
    .string()
    .regex(/^[^\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\ud800-\udfff]+$/u)
    .trim()
    .min(1)
    .max(max)
const body = z
  .string()
  .min(1)
  .max(24000)
  .regex(/^[^\u0000-\u0008\u000b-\u001f\u007f\ud800-\udfff]+$/u)
  .refine((s) => !!s.trim())
const opened = z
  .union([z.iso.date(), z.iso.datetime({ offset: true })])
  .refine((s) => s.length <= 40)
export const ticketRow = z
  .strictObject({
    line: lineNumber,
    system: plain(64),
    ticket: plain(96),
    title: plain(180).optional(),
    body: body.optional(),
    author: plain(180).optional(),
    opened: opened.optional(),
  })
  .refine((r) => !!(r.title || r.body), { path: ['title'] })
  .refine((r) => ticketText(r).length <= 24000, { path: ['body'] })
export type TicketRow = z.infer<typeof ticketRow>
export function ticketText(r: { title?: string; body?: string }) {
  return [r.title, r.body].filter(Boolean).join('\n')
}
export function ticketKey(r: Pick<TicketRow, 'system' | 'ticket'>) {
  return JSON.stringify([r.system, r.ticket])
}
export const ticketRows = z
  .array(ticketRow)
  .min(1)
  .max(recordLimit)
  .refine((rows) => rows.every((row, i) => i === 0 || row.line > rows[i - 1]!.line))
  .refine((rows) => new TextEncoder().encode(JSON.stringify(rows)).byteLength <= rowsLimit)
export const ticketInput = z.strictObject({ rows: ticketRows })
const proof = z.string().regex(/^[a-f0-9]{64}$/)
export const ticketCommit = ticketInput.extend({ type: z.literal('import.tickets'), token: proof })
export type TicketCommit = z.infer<typeof ticketCommit>

const editable = ['title', 'body', 'author', 'opened'] as const
const state = z.enum(['pending', 'linked', 'dismissed'])
export type PreviousTicket = {
  row: TicketRow
  version: number
  state: z.infer<typeof state>
  requirement?: string
}
const decision = z.strictObject({
  line: lineNumber,
  status: z.enum(['add', 'skip', 'conflict']),
  otherLine: lineNumber.optional(),
  existing: z
    .strictObject({ version: z.int().positive(), state, requirement: z.string().optional() })
    .optional(),
  changes: z.array(z.enum(editable)).optional(),
})
export type Decision = z.infer<typeof decision>
const count = z.int().nonnegative().max(recordLimit)
export const ticketPreview = z.strictObject({
  added: count,
  skipped: count,
  conflicts: count,
  items: z.array(decision).max(recordLimit),
  token: proof.optional(),
})
export type TicketPreview = z.infer<typeof ticketPreview>
export const ticketHistoryQuery = z.strictObject({
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
})
const receipt = z.strictObject({
  id: z.uuid(),
  createdAt: z.iso.datetime(),
  by: z.strictObject({ id: z.string(), name: z.string() }),
  added: count.min(1),
  skipped: count,
})
export const ticketHistory = z.strictObject({
  offset: z.int().nonnegative(),
  total: z.int().nonnegative(),
  items: z.array(receipt).max(historyLimit),
})
export type Receipt = z.infer<typeof receipt>
export type TicketHistory = z.infer<typeof ticketHistory>
export type TicketOrigin = Pick<TicketRow, 'line' | 'system' | 'ticket' | 'title' | 'opened'> & {
  batch: string
  hasAuthor: boolean
}

function changed(a: TicketRow, b: TicketRow) {
  return editable.filter((key) => a[key] !== b[key])
}
export function compareTickets(
  rows: TicketRow[],
  lookup: (row: TicketRow) => PreviousTicket | undefined,
): TicketPreview {
  const groups = new Map<
    string,
    { first: TicketRow; collision?: TicketRow; prior?: PreviousTicket }
  >()
  for (const row of rows) {
    const key = ticketKey(row)
    const group = groups.get(key)
    if (!group) groups.set(key, { first: row, prior: lookup(row) })
    else if (!group.collision && changed(row, group.first).length) group.collision = row
  }
  const items = rows.map((row): Decision => {
    const { first, collision, prior } = groups.get(ticketKey(row))!
    const { line } = row
    if (prior) {
      const { row: stored, ...existing } = prior
      const changes = changed(row, stored)
      return changes.length
        ? { line, status: 'conflict', existing, changes }
        : { line, status: 'skip', existing }
    }
    if (collision) {
      const other = changed(row, first).length ? first : collision
      return { line, status: 'conflict', otherLine: other.line, changes: changed(row, other) }
    }
    return line === first.line
      ? { line, status: 'add' }
      : { line, status: 'skip', otherLine: first.line }
  })
  return {
    added: items.filter((i) => i.status === 'add').length,
    skipped: items.filter((i) => i.status === 'skip').length,
    conflicts: items.filter((i) => i.status === 'conflict').length,
    items,
  }
}
