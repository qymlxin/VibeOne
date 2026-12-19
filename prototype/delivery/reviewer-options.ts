import type { Actor, reviewConflict } from '../../packages/contracts/model.ts'

export type ReviewerChoice = Actor & { conflict?: ReturnType<typeof reviewConflict> }
export type ReviewerOptions = {
  stage: 'review' | 'codeReview' | 'acceptance'
  preview: boolean
  separate: boolean
  eligible: ReviewerChoice[]
  excluded: ReviewerChoice[]
  administrator?: Actor
  alternate?: { submitter: Actor; signer: Actor }
}
