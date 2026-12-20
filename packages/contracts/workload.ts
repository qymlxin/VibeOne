import type { Stage, TaskRole } from './model.ts'

export const workloadPageSize = 12
export const maxReference = 10_000
export const workloadReasonLimit = 240
export const taskStates = ['ready', 'doing', 'waiting', 'planned', 'held'] as const
export const taskFilters = ['all', ...taskStates, 'handover', 'unsplit'] as const
export const memberFilters = ['assigned', 'all', 'over', 'handover'] as const
export type WorkState = (typeof taskStates)[number]
export type WorkloadCounts = Record<WorkState, number> & { open: number; handover: number }
export type WorkloadSummary = WorkloadCounts & {
  people: number
  over: number
  unsplit: number
  stamp: string
}
export type WorkloadMember = WorkloadCounts & {
  id: string
  name: string
  eligible: boolean
  limit?: number
}
export type WorkloadRow = {
  requirement: string
  title: string
  stage: Stage
  task?: {
    id: string
    title: string
    role: TaskRole
    owner: string
    ownerName: string
    state: WorkState
    handover: boolean
    locked: boolean
    firstPending?: string
  }
}
type Search = { q: string; offset: number }
export type WorkloadQuery = Search &
  (
    | { view: 'members'; scope: (typeof memberFilters)[number] }
    | { view: 'tasks'; scope: (typeof taskFilters)[number]; owner?: string }
  )
export type WorkloadPage = { offset: number; total: number; stamp: string } & (
  { view: 'members'; items: WorkloadMember[] } | { view: 'tasks'; items: WorkloadRow[] }
)

export type CapacityChange = Extract<
  import('./commands.ts').IterationCommand,
  { type: 'iteration.capacity' }
>
export type WorkloadArchive = import('./model.ts').RecordBase & {
  status: 'closed'
  members: WorkloadMember[]
  entries: { requirement: string; task?: Omit<NonNullable<WorkloadRow['task']>, 'ownerName'> }[]
}
export const excess = (member: Pick<WorkloadMember, 'open' | 'limit'>) =>
  member.limit === undefined ? 0 : Math.max(0, member.open - member.limit)
