import { allowed, reviewConflict, type Actor, type Member, type Requirement } from './model.ts'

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

const actor = ({ id, name }: Member): Actor => ({ id, name })
const canSubmit = (member: Member, stage: 'review' | 'codeReview') =>
  stage === 'review' ? allowed(member, 'developer', 'product') : allowed(member, 'developer')

function projectSubmission(item: Requirement, sender: Member) {
  const stage =
    item.stage === 'design' ? 'review' : item.stage === 'development' ? 'codeReview' : undefined
  if (!stage || !canSubmit(sender, stage)) return
  return { ...item, stage, submittedBy: actor(sender) } satisfies Requirement
}

// Preview only when a current operator is supplied. Stored reviews never
// substitute today's viewer or coordinator for the original submitter.
export function reviewerOptions(
  item: Requirement,
  members: Member[],
  separate: boolean,
  submitter?: string,
): ReviewerOptions | undefined {
  if (item.status === 'withdrawn') return
  const sender = submitter === undefined ? undefined : members.find((m) => m.id === submitter)
  if (submitter !== undefined && !sender) return
  const projected = sender ? projectSubmission(item, sender) : item
  if (!projected) return
  const { stage } = projected
  if (stage !== 'review' && stage !== 'codeReview' && stage !== 'acceptance') return

  const options: ReviewerOptions = {
    stage,
    preview: !!sender,
    separate,
    eligible: [],
    excluded: [],
  }
  for (const m of members) {
    if (!allowed(m, 'reviewer')) continue
    if (!options.administrator && allowed(m, 'admin')) options.administrator = actor(m)
    const conflict = separate ? reviewConflict(projected, m.id) : undefined
    if (conflict) options.excluded.push({ ...actor(m), conflict })
    else options.eligible.push(actor(m))
  }

  if (
    sender &&
    !options.eligible.length &&
    separate &&
    allowed(sender, 'reviewer') &&
    stage !== 'acceptance'
  ) {
    // Changing the submitter only removes that person's own submission
    // conflict. An author or finisher may still have to stand aside.
    const other = members.find((m) => m.id !== sender.id && canSubmit(m, stage))
    if (other && !reviewConflict({ ...projected, submittedBy: actor(other) }, sender.id))
      options.alternate = { submitter: actor(other), signer: actor(sender) }
  }
  return options
}
