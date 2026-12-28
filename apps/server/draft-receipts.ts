import type {
  IntakeDraft,
  DraftList,
  DraftSummary,
  DraftTarget,
  ReviewedInput,
  OpenDraft,
  ReviewedDraft,
} from '../../packages/contracts/intake-drafts.ts'
import { excerpt } from '../../packages/contracts/draft-excerpts.ts'
import { allowed, type Intake } from '../../packages/contracts/model.ts'
import { authorize, digest } from './config.ts'
import { actor, type Context } from './context.ts'
import { conflict, notFound, requireThat } from './errors.ts'

function fresh(row: IntakeDraft, entries: Intake[]) {
  return (
    row.sources.length === entries.length &&
    entries.every(
      (e, i) =>
        e.id === row.sources[i]!.id &&
        e.version === row.sources[i]!.version &&
        e.state === 'pending',
    )
  )
}

function event(ctx: Context, row: IntakeDraft, type: string, requirement?: string) {
  ctx.store.event(ctx.project.id, ctx.member, {
    type,
    subject: row.id,
    requirement,
    note: row.provider + ' · ' + row.sources.length,
  })
}

function own(ctx: Context, id: string, version?: number) {
  authorize(ctx.member, 'product')
  const row = ctx.store.find(ctx.project.id, 'intakeDraft', id)
  if (!row || row.actor.id !== ctx.member.id) notFound()
  if (version !== undefined && version !== row.version) conflict()
  return row
}

function response(row: IntakeDraft): ReviewedDraft {
  if (!row.result) return notFound()
  return {
    ...row.result.draft,
    receipt: {
      request: row.id,
      provider: row.provider,
      actor: row.actor.name,
      at: row.createdAt,
      ...(row.excerpts ? { excerpts: row.excerpts } : {}),
      ...(row.result.references ? { references: row.result.references } : {}),
    },
  }
}

// Construct the only business text a provider can see, before reserving or dispatching.
export function draftCopies(entries: Intake[], proof?: ReviewedInput['excerpts']) {
  if (proof && proof.ranges.length !== entries.length) conflict('片段与所选消息不一致，请重新核对')
  const messages = entries.map(({ text }, i) => {
    if (!proof) return text
    const copy = excerpt(text, proof.ranges[i]!)
    requireThat(copy && copy.length <= 24000, '片段无效或单条超过限制，请重新核对')
    return copy
  })
  const body = JSON.stringify(messages)
  requireThat(body.length <= 32000, '所选内容过长，请缩短片段或分批整理')
  if (proof && proof.sha256 !== digest(body)) conflict('发送副本与预览不一致，请重新核对')
  return messages
}

// Called with the current ordered sources inside the reservation transaction.
export function reserveDraft(
  ctx: Context,
  input: ReviewedInput,
  destination: DraftTarget,
  entries: Intake[],
) {
  const { store, project, member } = ctx
  authorize(member, 'product')
  if (input.target !== destination.revision) conflict('整理服务已变更，请刷新后重新核对')
  if (
    input.items.length !== entries.length ||
    entries.some(
      (entry, i) =>
        entry.id !== input.items[i] ||
        entry.version !== input.versions[i] ||
        entry.state !== 'pending',
    )
  )
    conflict('所选收件已经变化，请重新核对')
  const prior = store.find(project.id, 'intakeDraft', input.request)
  if (prior) {
    if (
      prior.actor.id !== member.id ||
      prior.target !== input.target ||
      JSON.stringify(prior.excerpts) !== JSON.stringify(input.excerpts) ||
      prior.status !== 'ready' ||
      !fresh(prior, entries)
    )
      conflict('此请求已有记录，未再次发送。请查看「我的草稿」')
    return { existing: response(prior) }
  }
  const messages = draftCopies(entries, input.excerpts)
  const record = store.insert(
    project.id,
    'intakeDraft',
    {
      target: input.target,
      provider: destination.provider,
      status: 'requested',
      actor: actor(member),
      ...(input.excerpts ? { excerpts: input.excerpts } : {}),
      sources: entries.map(({ id, version }) => ({ id, version })),
    },
    input.request,
  )
  event(ctx, record, 'intake.draftRequested')
  return { record, messages }
}

export function finishDraft(
  ctx: Context,
  reservation: IntakeDraft,
  result?: IntakeDraft['result'],
) {
  const { store, project } = ctx
  const saved = store.atomic(() => {
    const row = store.get(project.id, 'intakeDraft', reservation.id, reservation.version)
    if (row.status !== 'requested' || row.actor.id !== ctx.member.id) conflict()
    const current = project.members.find((m) => m.id === row.actor.id)
    const valid =
      !!current &&
      allowed(current, 'product') &&
      fresh(
        row,
        row.sources.map((s) => store.get(project.id, 'intake', s.id)),
      )
    const status = !valid ? 'outdated' : result ? 'ready' : 'failed'
    const next = store.save(project.id, 'intakeDraft', {
      ...row,
      status,
      ...(status === 'ready' ? { result } : {}),
    })
    event(
      ctx,
      next,
      status === 'ready'
        ? 'intake.draftReady'
        : status === 'outdated'
          ? 'intake.draftOutdated'
          : 'intake.draftFailed',
    )
    return next
  })
  if (saved.status === 'outdated') conflict('来源或权限已更新，未保留返回内容。请重新核对')
  return saved.status === 'ready' ? response(saved) : undefined
}

export function adoptDraft(ctx: Context, id: string, entries: Intake[], requirement: string) {
  const row = own(ctx, id)
  if (row.status !== 'ready' || !row.result || !fresh(row, entries))
    conflict('草稿已处理或来源不符，请重新核对')
  ctx.store.save(ctx.project.id, 'intakeDraft', { ...row, status: 'adopted', requirement })
  event(ctx, row, 'intake.draftAdopted', requirement)
}

// An interrupted request has no retry loop. A later acknowledgement cannot overwrite a discard.
function uncertain(row: IntakeDraft, now: string) {
  return Date.parse(now) - Date.parse(row.createdAt) > 60_000
}

export function discardDraft(ctx: Context, ref: { id: string; version: number }) {
  const row = own(ctx, ref.id, ref.version)
  requireThat(
    row.status !== 'adopted' &&
      row.status !== 'discarded' &&
      (row.status !== 'requested' || uncertain(row, ctx.store.now())),
    '草稿处理中或已处理，请刷新后核对',
    409,
  )
  const next = ctx.store.save(ctx.project.id, 'intakeDraft', {
    ...row,
    status: 'discarded',
    result: undefined,
  })
  event(ctx, next, 'intake.discardDraft')
  return { id: next.id, version: next.version }
}

export function readDraft(ctx: Context, id: string): OpenDraft {
  const { project, store } = ctx
  const row = store.get(project.id, 'intakeDraft', id)
  if (row.status !== 'adopted') {
    own(ctx, id)
    if (row.status !== 'ready') conflict('草稿尚不可用，请核对状态')
  }
  const entries = row.sources.map((s) => store.get(project.id, 'intake', s.id))
  if (row.status === 'adopted') {
    if (
      !row.requirement ||
      entries.some((e) => e.state !== 'linked' || e.requirement !== row.requirement)
    )
      notFound()
    store.get(project.id, 'requirement', row.requirement)
  } else if (!fresh(row, entries)) conflict('草稿来源已经变化，请重新核对')
  if (row.excerpts) draftCopies(entries, row.excerpts)
  return { draft: response(row), entries }
}

export function draftList(ctx: Context, offset: number): DraftList {
  const { db, now } = ctx.store
  authorize(ctx.member, 'product')
  const where =
    " FROM records d WHERE d.project=? AND d.kind='intakeDraft' AND d.status IN ('requested','ready','failed','outdated') AND json_extract(d.body,'$.actor.id')=?"
  const args = [ctx.project.id, ctx.member.id]
  const rows = db
    .prepare(
      `SELECT d.body, EXISTS(
    SELECT 1 FROM json_each(d.body,'$.sources') AS s LEFT JOIN records i
      ON i.project=d.project AND i.kind='intake' AND i.id=json_extract(s.value,'$.id')
    WHERE i.status IS NOT 'pending' OR i.version<>json_extract(s.value,'$.version')
  ) stale` +
        where +
        ' ORDER BY d.updated DESC,d.rowid DESC LIMIT 20 OFFSET ?',
    )
    .all(...args, offset)
  const at = now()
  const items = rows.map((record): DraftSummary => {
    const row = JSON.parse(String(record.body)) as IntakeDraft
    if (row.status === 'adopted' || row.status === 'discarded') return notFound()
    const state =
      row.status === 'ready' && record.stale
        ? 'outdated'
        : row.status === 'requested' && uncertain(row, at)
          ? 'uncertain'
          : row.status
    return {
      id: row.id,
      version: row.version,
      state,
      provider: row.provider,
      count: row.sources.length,
      at: row.createdAt,
      title: row.result?.draft.title,
    }
  })
  return { items, offset, total: Number(db.prepare('SELECT COUNT(*) n' + where).get(...args)!.n) }
}
