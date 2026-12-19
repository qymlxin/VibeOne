import type { Actor } from '../../packages/contracts/model.ts'
export const clarifyingMax = 15
export type Clarification = {
  id: string
  question: string
  actor: Actor
  at: string
  decisions: {
    actor: Actor
    outcome: 'answered' | 'excluded' | 'reopened'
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
