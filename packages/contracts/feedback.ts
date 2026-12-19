import { z } from 'zod'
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
    action: z.literal('reconcile'),
    id: token,
    version: z.int().positive(),
    resolution: z.enum(['confirmed', 'missing']),
    reference: z.string().regex(/^[a-zA-Z0-9_.:\/-]{1,128}$/),
  }),
])
export type Action = z.infer<typeof feedbackAction>
export type State = 'sending' | 'accepted' | 'rejected' | 'unknown' | 'confirmed' | 'missing'
export interface Option {
  topic: Topic
  title: string
  message: string
  review: string
  state?: State
  canSend: boolean
}
export interface Receipt {
  id: string
  version: number
  at: string
  target: string
  title: string
  state: State
  reference?: string
  actor: string
  attempts: number
  reason?: string
}
export interface Report {
  targets: { source: string; target: string; options: Option[]; issue?: string; canAsk?: true }[]
  history: Receipt[]
}
export interface ReplyRecord extends RecordBase {
  earlier?: Receipt[]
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
