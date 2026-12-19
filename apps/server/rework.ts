import type { Requirement } from '../../packages/contracts/model.ts'
import {
  affectedTaskIds,
  type ReworkImpact,
  type CompletionProof,
} from '../../packages/contracts/rework.ts'
import type { Context } from './context.ts'
import { requireThat, notFound } from './errors.ts'
import { proofLocator, taskCheckpoint, readRecordedProof } from './task-proof.ts'

export function resetTasks(item: Requirement, selected: string[]): ReworkImpact {
  requireThat(new Set(selected).size === selected.length, '请勿重复选择任务')
  const plan = new Map(item.tasks.map((task) => [task.id, task]))
  const tasks = affectedTaskIds(item.tasks, selected).map((id) => {
    const task = plan.get(id)
    requireThat(task, '任务不属于当前需求')
    return task
  })
  const prior = tasks.map(taskCheckpoint)
  for (const task of tasks) {
    task.status = 'todo'
    delete task.evidence
    delete task.completedBy
    delete task.completionSequence
  }
  return { revision: item.version + 1, selected: [...selected], prior }
}

export function reworkNote({ selected, prior }: ReworkImpact) {
  const sources = prior.filter((t) => t.sequence).map((t) => t.id + ' #' + t.sequence)
  return (
    '重开 ' +
    prior.map((t) => t.id).join('、') +
    ' · 直接选择 ' +
    selected.join('、') +
    (sources.length ? ' · 原完成审计 ' + sources.join('、') : '')
  )
}

// The client identifies an impact, never an arbitrary audit row.
export function readReworkProof(ctx: Context, params: unknown): CompletionProof {
  const { id, revision, task } = proofLocator.parse(params)
  const item = ctx.store.get(ctx.project.id, 'requirement', id)
  const decision = item.decisions.find(
    (d) =>
      d.outcome === 'return' &&
      (d.stage === 'codeReview' || d.stage === 'acceptance') &&
      d.rework?.revision === revision &&
      d.reopened?.includes(task),
  )
  const rework = decision?.rework ?? item.lastManualRework?.rework
  const previous = rework?.prior.find((t) => t.id === task)
  const target = item.tasks.find((t) => t.id === task)
  if (rework?.revision !== revision) notFound()
  return readRecordedProof(ctx, id, target, previous)
}
