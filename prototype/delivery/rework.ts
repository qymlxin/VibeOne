import type {
  AcceptanceCheck,
  Actor,
  Decision,
  Requirement,
  Task,
} from '../../packages/contracts/model.ts'

export interface ReworkImpact {
  revision: number
  selected: string[]
  prior: {
    id: string
    owner: string
    status: Task['status']
    completedBy?: string
    sequence?: number
    evidenceSha256?: string
  }[]
}

export interface ManualRework {
  at: string
  actor: Actor
  rework: ReworkImpact
}

export interface CompletionProof {
  sequence: number
  at: string
  actor: Actor
  evidence: string
}

export function affectedTaskIds(tasks: Pick<Task, 'id' | 'dependencies'>[], selected: string[]) {
  const dependants = new Map<string, string[]>()
  for (const task of tasks) {
    for (const id of task.dependencies) {
      const children = dependants.get(id) ?? []
      children.push(task.id)
      dependants.set(id, children)
    }
  }
  const affected = new Set(selected)
  for (const id of affected) {
    for (const child of dependants.get(id) ?? []) affected.add(child)
  }
  return [...affected]
}

export function openStandards(criteria: string[], checks: AcceptanceCheck[], revision?: number) {
  const latest = new Map<number, AcceptanceCheck['verdict']>()
  for (const check of checks) {
    if (check.revision === revision) latest.set(check.criterion, check.verdict)
  }
  return criteria
    .map((title, index) => ({ title, index, verdict: latest.get(index) }))
    .filter((item) => item.verdict !== 'passed')
}

export function currentReturn(item: Requirement): Decision | undefined {
  const decision = item.decisions.at(-1)
  if (
    item.stage === 'development' &&
    item.status !== 'withdrawn' &&
    decision?.outcome === 'return' &&
    (decision.stage === 'codeReview' || decision.stage === 'acceptance') &&
    decision.revision === item.submittedRevision
  )
    return decision
}
