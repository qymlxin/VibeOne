import { z } from 'zod'
import { clarifyingMax } from './clarifications.ts'

const digest = z.string().regex(/^[a-f0-9]{64}$/)
export const feishuQuestionQuery = z.strictObject({ source: digest })
export const questionId = z.string().regex(/^Q-(?:[1-9]|1[0-5])$/)
export const questionTemplate = z.enum(['scope', 'access', 'time', 'format', 'errors', 'criteria'])
const choice = z.strictObject({
  questionId,
  template: questionTemplate,
  title: z.string().min(1).max(32),
  message: z.string().min(1).max(480),
  review: digest,
  state: z.enum(['sending', 'accepted', 'rejected', 'unknown', 'confirmed', 'missing']).optional(),
  canSend: z.boolean(),
})
export const feishuQuestionMenu = feishuQuestionQuery.extend({
  questions: z
    .array(
      z.strictObject({
        id: questionId,
        question: z.string().min(1).max(480),
        options: z.array(choice).length(questionTemplate.options.length),
      }),
    )
    .max(clarifyingMax),
})

export type QuestionTemplate = z.infer<typeof questionTemplate>
export type QuestionChoice = z.infer<typeof choice>
export type QuestionMenu = z.infer<typeof feishuQuestionMenu>
