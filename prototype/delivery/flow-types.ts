import type { Stage } from '../../packages/contracts/model.ts'
import type { UsageWindow } from '../../packages/contracts/usage.ts'

export const measurements = ['delivery', 'deploy', 'rollback', 'recovery'] as const
export const queues = ['backlog', 'overdue', 'blocked'] as const
export const scopes = [...measurements, ...queues, 'active'] as const
export const pageSize = 20
export type FlowStage = Exclude<Stage, 'done'>
export type FlowScope = (typeof scopes)[number]
export type FlowSelection = {
  days: UsageWindow
  scope: FlowScope
  stage?: FlowStage
  revision?: string
  offset: number
}
export type FlowInterval = {
  total: number
  missing: number
  medianMs: number | null
  p90Ms: number | null
}
export type FlowDispatch = { succeeded: number; failed: number; unconfirmed: number }
export type FlowQueue = { backlog: number; overdue: number; blocked: number }
export type FlowRow = {
  id: string
  at: string
  state:
    | FlowStage
    | 'open'
    | 'acknowledged'
    | 'delivered'
    | 'resolved'
    | 'missing'
    | 'succeeded'
    | 'failed'
    | 'unconfirmed'
  start?: string
  elapsedMs?: number
  attempt?: string
  overdue?: boolean
  blocked?: boolean
}
export type FlowReport = {
  format: 'io.vibeone.project-flow.v1'
  project: string
  demo: boolean
  captured: string
  from: string
  days: UsageWindow
  revision: string
  delivery: FlowInterval
  deploy: FlowDispatch
  rollback: FlowDispatch
  recovery: FlowInterval
  active: number
  stages: (FlowQueue & { stage: FlowStage })[]
  page: { scope: FlowScope; stage?: FlowStage; offset: number; total: number; items: FlowRow[] }
}
