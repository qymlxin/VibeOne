import { z } from 'zod'
import { id, revision, type Command } from './commands.ts'
import { clarifyingMax, replyPageSize } from './clarifications.ts'
import { stages } from './model.ts'
import { questionId } from './feishu-questions.ts'
import { gitlabProjectUrl } from './gitlab-replies.ts'
import { replyProvider, replyDecision, replyRef, type ReplyRef } from './source-replies.ts'

export { replyPageSize }
export const replyOffsetLimit = 1_000_000
export const replyQuery = z.strictObject({
  requirement: id.optional(),
  status: z.enum(['pending', 'reviewed']).default('pending'),
  offset: z
    .string()
    .regex(/^(0|[1-9]\d{0,4}0|1000000)$/)
    .describe('A multiple of 10 from 0 to 1000000')
    .default('0'),
})
const item = revision.extend({ title: z.string().min(1).max(180), stage: z.enum(stages) })
const githubComment = z
  .string()
  .regex(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/[1-9]\d*#issuecomment-[1-9]\d*$/)
  .max(500)
const gitlabComment = z
  .string()
  .max(1100)
  .regex(/\/-\/issues\/[1-9]\d*#note_[1-9]\d*$/)
  .refine(
    (value) => gitlabProjectUrl.safeParse(value.slice(0, value.lastIndexOf('/-/issues/'))).success,
  )
const row = replyRef
  .extend({
    provider: replyProvider,
    postedAt: z.iso.datetime(),
    source: z.string().max(180),
    original: z.string().max(181),
    author: z.string().max(180),
    text: z.string().max(12000),
    url: z.union([githubComment, gitlabComment]).optional(),
    item: item.optional(),
    mode: z.enum([
      'answer',
      'follow',
      'unlinked',
      'inactive',
      'withdrawn',
      'blocked',
      'noQuestions',
    ]),
    questions: z.array(z.strictObject({ id, question: z.string().max(480) })).max(clarifyingMax),
    decision: replyDecision.optional(),
    direct: z
      .strictObject({
        questionId,
        title: z.string().min(1).max(32),
        message: z.string().min(1).max(480),
      })
      .optional(),
  })
  .refine(
    (row) =>
      !row.url ||
      (row.provider === 'github' && githubComment.safeParse(row.url).success) ||
      (row.provider === 'gitlab' && gitlabComment.safeParse(row.url).success),
  )
  .refine(
    (row) =>
      !row.direct ||
      (row.provider === 'feishu' &&
        row.mode === 'answer' &&
        !row.decision &&
        row.questions.some((q) => q.id === row.direct?.questionId)),
  )
export const replyPage = z.strictObject({
  items: z.array(row).max(replyPageSize),
  more: z.boolean(),
})
export type ReplyRow = z.infer<typeof row>
export type ReplyPage = z.infer<typeof replyPage>
export type ReplyItem = z.infer<typeof item>
export type ReplyAction =
  | Extract<Command, { type: 'intake.dismissReply' }>
  | (Extract<Command, { type: 'requirement.answer' }> & {
      outcome: 'answered' | 'excluded'
      reply: ReplyRef
    })
