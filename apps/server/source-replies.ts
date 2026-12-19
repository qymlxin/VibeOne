import { openQuestions } from '../../packages/contracts/clarifications.ts'
import { allowed, type Requirement, type Intake } from '../../packages/contracts/model.ts'
import {
  replyPage,
  replyQuery,
  replyPageSize,
  replyOffsetLimit,
  type ReplyRow,
} from '../../packages/contracts/reply-page.ts'
import type { SourceReply } from '../../packages/contracts/source-replies.ts'
import { authorize } from './config.ts'
import { hasActiveRun, type Context } from './context.ts'
import { withdrawn } from './reply-decisions.ts'
import { directQuestion } from './feishu-direct.ts'
import { currentThread } from './reply-thread.ts'

export function pendingReplies({ store, project, member }: Context) {
  if (!allowed(member, 'product')) return
  if (
    project.github?.replies ||
    project.gitlab?.replies ||
    project.feishu?.replies ||
    store.db
      .prepare("SELECT 1 FROM records WHERE project=? AND kind='sourceReply' LIMIT 1")
      .get(project.id)
  )
    return store.count(project.id, 'sourceReply', 'pending')
}

export function hasReplySource({ store, project, member }: Context, requirement: string) {
  if (!allowed(member, 'product')) return
  const bound = store.db
    .prepare(
      `
    SELECT 1 FROM records i INDEXED BY by_requirement
    CROSS JOIN records t ON t.project=i.project AND t.kind='replyThread' AND t.id=i.id
    WHERE i.project=? AND i.kind='intake' AND i.requirement=? LIMIT 1
  `,
    )
    .get(project.id, requirement)
  return bound ? true : undefined
}

function presentation(
  ctx: Context,
  reply: SourceReply,
  source: Intake,
  item?: Requirement,
): ReplyRow {
  const { store, project } = ctx
  const active =
    source.source === reply.provider && currentThread(store, project, source, reply.authorId)
  const questions = openQuestions(item?.clarifications)
  function mode(): ReplyRow['mode'] {
    if (!active) return 'inactive'
    if (!item) return 'unlinked'
    if (withdrawn(item)) return 'withdrawn'
    if (item.stage !== 'definition') return 'follow'
    if (hasActiveRun(ctx, item.id)) return 'blocked'
    return questions.length ? 'answer' : 'noQuestions'
  }
  const state = mode()
  const { id, version, provider, postedAt, text, decision } = reply
  const direct =
    state === 'answer' && item && !decision && provider === 'feishu' && reply.directParent
      ? directQuestion(ctx, source.id, reply.directParent, postedAt, { source, item })
      : undefined
  const issue = provider === 'github' || provider === 'gitlab'
  const anchor = provider === 'gitlab' ? '#note_' : '#issuecomment-'
  return {
    id,
    version,
    provider,
    postedAt,
    text,
    decision,
    ...(direct ? { direct } : {}),
    source: issue ? source.origin : '原消息回复',
    author: issue ? reply.author : '原消息发送人',
    url:
      issue && source.url && (provider !== 'gitlab' || active)
        ? source.url + anchor + reply.externalId
        : undefined,
    original: source.text.length > 180 ? source.text.slice(0, 180) + '…' : source.text,
    item: item && { id: item.id, version: item.version, title: item.title, stage: item.stage },
    mode: state,
    questions:
      state === 'answer' && !decision
        ? questions.map(({ id, question }) => ({ id, question }))
        : [],
  }
}

export function sourceReplies(ctx: Context, raw: unknown) {
  const { store, project, member } = ctx
  authorize(member, 'product')
  const query = replyQuery.parse(raw)
  const { status, requirement } = query
  const p = project.id
  const offset = Number(query.offset)
  const limit = replyPageSize + 1
  const origins = new Map<string, Requirement>()
  const sources = new Map<string, Intake>()
  if (requirement) origins.set(requirement, store.get(p, 'requirement', requirement))
  // Resolve the link at read time so replies arriving before triage stay on the original.
  // Start at this requirement's indexed intake IDs, then its reply resource index.
  const rows = requirement
    ? store.db
        .prepare(
          `
        SELECT r.id FROM records i INDEXED BY by_requirement
        CROSS JOIN records r INDEXED BY by_resource
        ON r.project=i.project AND r.kind='sourceReply' AND r.resource=i.id
        WHERE i.project=? AND i.kind='intake' AND i.requirement=? AND r.status=?
        ORDER BY r.updated DESC, r.rowid DESC LIMIT ? OFFSET ?
      `,
        )
        .all(p, requirement, status, limit, offset)
        .map(({ id }) => store.get(p, 'sourceReply', String(id)))
    : store.list(p, 'sourceReply', { status, limit, offset })
  const items = rows.slice(0, replyPageSize).map((reply) => {
    const source = sources.get(reply.resource) ?? store.get(p, 'intake', reply.resource)
    sources.set(source.id, source)
    let item
    if (source.state === 'linked' && source.requirement) {
      item = origins.get(source.requirement) ?? store.get(p, 'requirement', source.requirement)
      origins.set(item.id, item)
    }
    return presentation(ctx, reply, source, item)
  })
  return replyPage.parse({ items, more: rows.length > replyPageSize && offset < replyOffsetLimit })
}
