import type { RecordBase } from './model.ts'
import { z } from 'zod'

const positiveId = z.int().positive()
export const githubReplyPolicy = z
  .strictObject({
    repositoryId: positiveId,
    authors: z
      .array(positiveId)
      .min(1)
      .max(100)
      .refine((ids) => new Set(ids).size === ids.length),
    serviceId: positiveId.optional(),
  })
  .refine((p) => p.serviceId === undefined || !p.authors.includes(p.serviceId))
export const feishuReplyPolicy = z.strictObject({
  conversations: z
    .array(z.string().trim().min(1).max(100))
    .min(1)
    .max(100)
    .refine((ids) => new Set(ids).size === ids.length),
})

export const replyRef = z.strictObject({
  id: z.string().regex(/^[a-f0-9]{64}$/),
  version: z.int().positive(),
})
export type ReplyRef = z.infer<typeof replyRef>
export type ReplyProof = { id: string; sha256: string }
export interface ReplyThread extends RecordBase {
  provider: 'github' | 'feishu'
  authority: string
  objectId: string
}
export type ReplyDecision = {
  outcome: 'answered' | 'excluded' | 'dismissed' | 'followed'
  questionId?: string
  at: string
  by: string
  note: string
  requirement?: string
}
export interface SourceReply extends RecordBase {
  // Original intake ID, indexed through the existing resource column.
  resource: string
  provider: ReplyThread['provider']
  authorId: string
  author: string
  externalId: string
  postedAt: string
  text: string
  status: 'pending' | 'reviewed'
  decision?: ReplyDecision
}
