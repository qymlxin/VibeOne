import type { Task } from '../../packages/contracts/model.ts'
import type { ReworkImpact } from '../../packages/contracts/rework.ts'

export type MappedTask = Pick<Task, 'id' | 'title' | 'status' | 'owner' | 'dependencies'> & {
  criterionIndices?: number[]
}
export type TaskCheckpoint = ReworkImpact['prior'][number]
export interface RelatedTask {
  id: string
  title: string
  owner: string
  status: Task['status'] | 'waiting'
  checkpoint?: TaskCheckpoint
}
export interface CriterionRow {
  index: number
  title: string
  tasks: RelatedTask[]
}

// Historical callers provide both the frozen plan and its recorded states.
export function criteriaMap(
  criteria: string[],
  plan: MappedTask[],
  checkpoints?: TaskCheckpoint[],
) {
  const rows: CriterionRow[] = criteria.map((title, index) => ({ title, index, tasks: [] }))
  const past = checkpoints && new Map(checkpoints.map((t) => [t.id, t]))
  const done = new Set(plan.filter((t) => t.status === 'done').map((t) => t.id))
  for (const t of plan) {
    const checkpoint = past?.get(t.id)
    if (past && !checkpoint) continue
    const task: RelatedTask = {
      id: t.id,
      title: t.title,
      owner: checkpoint?.owner ?? t.owner,
      checkpoint,
      status:
        checkpoint?.status ?? (t.dependencies.every((id) => done.has(id)) ? t.status : 'waiting'),
    }
    for (const i of new Set(t.criterionIndices)) rows[i]?.tasks.push(task)
  }
  return rows
}

export function lostLinks(rows: CriterionRow[], task: string, selected: number[]) {
  return rows
    .filter(
      (row) => row.tasks.length === 1 && row.tasks[0]?.id === task && !selected.includes(row.index),
    )
    .map((row) => row.index)
}

export const criterionNumbers = (indices?: number[]) => indices?.map((i) => i + 1).join('、') ?? ''
