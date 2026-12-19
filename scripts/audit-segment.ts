import { mkdirSync, lstatSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import {
  auditBatch,
  auditCursor,
  auditEvent,
  type AuditRecord,
} from '../packages/contracts/audit.ts'
import { auditAnchor } from '../apps/server/audit-export.ts'
import { digest, projectKey } from '../apps/server/config.ts'
import { limitedText } from '../packages/contracts/http.ts'
import { folder, flushDir, textFile, writeFresh } from './instance-files.ts'
const level = /^[a-f0-9]{64}$/
const batchLimit = 20
const maxBytes = 24 * 1024 * 1024
const entries = 'events.jsonl',
  state = 'checkpoint.json'
const endpoint = z.string().refine((value) => {
  try {
    const url = new URL(value)
    return (
      value === url.origin &&
      (url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname)))
    )
  } catch {
    return false
  }
})
const manifest = z.strictObject({
  format: z.literal('io.vibeone.audit.v1'),
  origin: endpoint,
  project: projectKey,
  after: auditCursor,
  through: auditCursor,
  cursor: auditCursor,
  more: z.boolean(),
  created: z.iso.datetime(),
  events: z
    .int()
    .min(0)
    .max(batchLimit * 500),
  bytes: z.int().min(0).max(maxBytes),
  sha256: z.string().regex(level),
  previous: z.string().regex(level).optional(),
})
type Segment = z.infer<typeof manifest>
export class AuditFailure extends Error {}
function ensure(
  test: unknown,
  message = 'Invalid audit interval. Verify source and positions.',
): asserts test {
  if (!test) throw new AuditFailure(message)
}
function sequence(cursor: string) {
  const n = Number(cursor.split('.')[0])
  ensure(Number.isSafeInteger(n))
  return n
}
function checkRows(
  records: AuditRecord[],
  {
    project,
    after,
    cursor,
    through,
    more,
  }: Pick<Segment, 'project' | 'after' | 'cursor' | 'through' | 'more'>,
) {
  let current = sequence(after)
  const end = sequence(through)
  for (const row of records) {
    const n = row.data.sequence
    ensure(
      row.source === '/vibeone/projects/' + project &&
        row.id === project + '-' + n &&
        n > current &&
        n <= end,
    )
    current = n
  }
  ensure(cursor === (records.length ? auditAnchor(records.at(-1)) : after))
  ensure(more ? current < end && !!records.length : cursor === through)
}
export function verifySegment(path: string, pin?: string) {
  folder(path)
  const raw = textFile(join(path, state), 16384),
    checkpoint = digest(raw)
  ensure(pin === undefined || pin === checkpoint, 'Checkpoint digest mismatch.')
  const report = manifest.parse(JSON.parse(raw))
  const text = textFile(join(path, entries), maxBytes)
  ensure(
    Buffer.byteLength(text) === report.bytes && digest(text) === report.sha256,
    'Audit file checksum mismatch.',
  )
  ensure(text === '' || text.endsWith('\n'))
  const lines = text === '' ? [] : text.slice(0, -1).split('\n')
  ensure(lines.length === report.events)
  checkRows(
    lines.map((line) => auditEvent.parse(JSON.parse(line))),
    report,
  )
  return { ...report, checkpoint }
}
function credential(path: string) {
  const info = lstatSync(path)
  ensure(
    process.platform === 'win32' || (!(info.mode & 0o077) && info.uid === process.getuid?.()),
    'Expected an owner-only key file (0600).',
  )
  const value = textFile(path, 8194).replace(/\r?\n$/, '')
  ensure(/^[!-~]{32,8192}$/.test(value), 'Invalid collector key file.')
  return value
}
export async function collectSegment(
  args: {
    origin: string
    project: string
    keyFile: string
    to: string
    resume?: string
    pin?: string
    batches?: number
  },
  request: typeof fetch = fetch,
) {
  const origin = endpoint.parse(args.origin)
  const project = projectKey.parse(args.project)
  const max = z
    .int()
    .min(1)
    .max(batchLimit)
    .parse(args.batches ?? batchLimit)
  ensure(!args.pin || args.resume, 'Use a saved checkpoint digest only with --resume.')
  const previous = args.resume ? verifySegment(args.resume, args.pin) : undefined
  if (previous)
    ensure(
      previous.origin === origin && previous.project === project,
      'Checkpoint belongs to a different project or origin.',
    )
  const after = previous?.cursor ?? '0'
  let position = after,
    through = previous?.more ? previous.through : undefined,
    more = false
  const token = credential(args.keyFile)
  ensure(!lstatSync(args.to, { throwIfNoEntry: false }), 'Use a new directory for every segment.')
  const pages: string[] = []
  let bytes = 0,
    count = 0
  for (let i = 0; i < max; i++) {
    const url = new URL('/api/audit/' + project, origin)
    url.searchParams.set('after', position)
    if (through) url.searchParams.set('through', through)
    const res = await request(url, {
      headers: { authorization: 'Bearer ' + token, accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    })
    if (
      res.status !== 200 ||
      !res.headers.get('content-type')?.toLowerCase().startsWith('application/json')
    ) {
      await res.body?.cancel()
      throw new AuditFailure(
        res.status === 409
          ? 'Checkpoint rejected. Reconcile the restored project before resuming.'
          : 'Audit request failed (HTTP ' + res.status + ').',
      )
    }
    const result = auditBatch.parse(JSON.parse(await limitedText(res, 2 * 1024 * 1024)))
    ensure(!result.prior && result.project === project && result.end === sequence(result.through))
    if (through !== undefined) ensure(through === result.through)
    checkRows(result.events, { ...result, after: position })
    const text = result.events.map((row) => JSON.stringify(row) + '\n').join('')
    bytes += Buffer.byteLength(text)
    ensure(bytes <= maxBytes)
    pages.push(text)
    count += result.events.length
    through = result.through
    position = result.cursor
    more = result.more
    if (!more) break
  }
  const data = pages.join('')
  const saved = manifest.parse({
    format: 'io.vibeone.audit.v1',
    project,
    origin,
    created: new Date().toISOString(),
    after,
    through,
    cursor: position,
    more,
    bytes,
    events: count,
    sha256: digest(data),
    previous: previous?.checkpoint,
  })
  mkdirSync(args.to, { mode: 0o700 })
  writeFresh(join(args.to, entries), data)
  flushDir(args.to)
  writeFresh(join(args.to, state), JSON.stringify(saved, null, 2) + '\n')
  flushDir(args.to)
  return verifySegment(args.to)
}
