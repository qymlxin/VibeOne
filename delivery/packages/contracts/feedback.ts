import { z } from 'zod'
import { feedbackState } from './feedback-status.ts'
import { questionId, questionTemplate, type QuestionTemplate } from './feishu-questions.ts'
import type { RecordBase } from './model.ts'
export const feedbackProviders = ['github', 'gitlab', 'jira', 'feishu', 'dingtalk'] as const
export type FeedbackProvider = (typeof feedbackProviders)[number]
export interface ReplyAddress extends RecordBase {
  provider: FeedbackProvider
  authority: string
  address: string
  objectId?: string
}

export const topics = ['progress', 'scenario', 'criteria'] as const
export type Topic = (typeof topics)[number]
const token = z.string().regex(/^[a-f0-9]{64}$/)
export const feedbackAction = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('send'),
    source: token,
    topic: z.enum(topics),
    review: token,
  }),
  z.strictObject({
    action: z.literal('ask'),
    source: token,
    questionId,
    template: questionTemplate,
    review: token,
    confirmed: z.literal(true),
  }),
  z.strictObject({
    action: z.literal('reconcile'),
    id: token,
    version: z.int().positive(),
    resolution: z.enum(['confirmed', 'missing']),
    reference: z.string().regex(/^[a-zA-Z0-9_.:\/-]{1,128}$/),
  }),
])
export type Action = z.infer<typeof feedbackAction>
export type State = z.infer<typeof feedbackState>
const feedbackOption = z.strictObject({
  topic: z.enum(topics),
  title: z.string(),
  message: z.string(),
  review: token,
  state: feedbackState.optional(),
  canSend: z.boolean(),
})
export const feedbackReceipt = z.strictObject({
  id: token,
  version: z.int().positive(),
  at: z.iso.datetime(),
  target: z.string(),
  title: z.string(),
  state: feedbackState,
  direct: z
    .boolean()
    .optional()
    .describe(
      'On an accepted or reconciled Feishu question, true means the service retained a provider acknowledgement with direct reply evidence. Replies are checked separately.',
    ),
  reference: z.string().optional(),
  actor: z.string(),
  attempts: z.int().min(1).max(5),
  reason: z.string().optional(),
})
export const feedbackReport = z.strictObject({
  targets: z.array(
    z.strictObject({
      source: token,
      target: z.string(),
      options: z.array(feedbackOption).max(topics.length),
      issue: z.string().optional(),
      canAsk: z
        .literal(true)
        .optional()
        .describe(
          'Use the Feishu question preview for this source. It may have no open questions.',
        ),
    }),
  ),
  history: z.array(feedbackReceipt),
})
export type Option = z.infer<typeof feedbackOption>
export type Receipt = z.infer<typeof feedbackReceipt>
export type Report = z.infer<typeof feedbackReport>
export interface ReplyRecord extends RecordBase {
  earlier?: Receipt[]
  question?: { id: string; round: number; template: QuestionTemplate; title: string }
  // Indexed digest of project, Feishu app, room and provider acknowledgement.
  resource?: string
  questionAt?: string
  requirement: string
  source: string
  title: string
  message: string
  target: string
  status: State
  attempts: number
  actor: string
  reference?: string
  reason?: string
  request: string
}
