import type { Actor } from './model.ts'
export const clarifyingMax = 15
export const replyPageSize = 10
export type Clarification = {
  id: string
  question: string
  revision: number
  actor: Actor
  at: string
  decisions: {
    actor: Actor
    outcome: 'answered' | 'excluded' | 'reopened'
    revision: number
    reply?: import('./source-replies.ts').ReplyProof
    note: string
    at: string
  }[]
}
export function unresolved(q: Clarification) {
  const current = q.decisions.at(-1)
  return !current || current.outcome === 'reopened'
}
export function openQuestions(questions: Clarification[] = []) {
  return questions.filter(unresolved)
}
