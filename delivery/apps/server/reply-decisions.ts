import type { Requirement } from '../../packages/contracts/model.ts'
import type {
  ReplyDecision,
  ReplyRef,
  ReplyProof,
  SourceReply,
} from '../../packages/contracts/source-replies.ts'
import { authorize, digest } from './config.ts'
import type { Context } from './context.ts'
import { requireThat } from './errors.ts'
import { currentThread } from './reply-thread.ts'

export function withdrawn(item: Requirement) {
  return 'status' in item && item.status === 'withdrawn'
}

function pending(ctx: Context, ref: ReplyRef) {
  authorize(ctx.member, 'product')
  const row = ctx.store.get(ctx.project.id, 'sourceReply', ref.id, ref.version)
  requireThat(row.status === 'pending' && !row.decision, '回复已经处理，请刷新后核对。', 409)
  return row
}
function record(
  ctx: Context,
  row: SourceReply,
  choice: Omit<ReplyDecision, 'at' | 'by'>,
  origin?: string,
) {
  const { store, project, member } = ctx
  const updated = store.save(project.id, 'sourceReply', {
    ...row,
    status: 'reviewed',
    decision: { ...choice, at: store.now(), by: member.name },
  })
  store.event(project.id, member, {
    type: 'reply.' + choice.outcome,
    subject: row.id,
    requirement: origin,
    note: row.provider,
  })
  return { id: updated.id, version: updated.version }
}
export function dismissReply(ctx: Context, ref: ReplyRef, reason: string) {
  return record(ctx, pending(ctx, ref), { outcome: 'dismissed', note: reason })
}

type Adoption =
  | { outcome: 'answered' | 'excluded'; questionId: string; note: string }
  | { outcome: 'followed'; requirement: string; note: string }

// The caller has already loaded the exact requirement revision and checked its stage.
// Link the original source again at commit time. Never trust a client-supplied target.
export function adoptReply(
  ctx: Context,
  origin: Requirement,
  ref: ReplyRef,
  choice: Adoption,
): ReplyProof {
  const row = pending(ctx, ref)
  const source = ctx.store.get(ctx.project.id, 'intake', row.resource)
  requireThat(
    !withdrawn(origin) &&
      source.state === 'linked' &&
      source.requirement === origin.id &&
      row.provider === source.source &&
      currentThread(ctx.store, ctx.project, source, row.authorId),
    '原消息、需求或回复授权已变化，请刷新后核对。',
    409,
  )
  record(ctx, row, choice, origin.id)
  return {
    id: row.id,
    sha256: digest(
      JSON.stringify([
        row.id,
        row.resource,
        row.provider,
        row.authorId,
        row.externalId,
        row.postedAt,
        row.text,
      ]),
    ),
  }
}
