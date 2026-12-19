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
export const replyProvider = z.enum(['github', 'gitlab', 'feishu'])
export interface ReplyThread extends RecordBase {
  provider: z.infer<typeof replyProvider>
  authority: string
  objectId: string
}
export const replyDecision = z.strictObject({
  outcome: z.enum(['answered', 'excluded', 'dismissed', 'followed']),
  questionId: z.string().max(128).optional(),
  at: z.iso.datetime(),
  by: z.string().max(100),
  note: z.string().max(1200),
  requirement: z.string().max(128).optional(),
})
export type ReplyDecision = z.infer<typeof replyDecision>
export interface SourceReply extends RecordBase {
  // Original intake ID, indexed through the existing resource column.
  resource: string
  // Parent acknowledgement digest, recorded only on first verified receipt.
  directParent?: string
  provider: ReplyThread['provider']
  authorId: string
  author: string
  externalId: string
  postedAt: string
  text: string
  status: 'pending' | 'reviewed'
  decision?: ReplyDecision
}
