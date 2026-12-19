import type { RecordBase } from './model.ts'
export const feedbackProviders = ['github', 'gitlab', 'jira', 'feishu', 'dingtalk'] as const
export type FeedbackProvider = (typeof feedbackProviders)[number]
export interface ReplyAddress extends RecordBase {
  provider: FeedbackProvider
  authority: string
  address: string
  objectId?: string
}
