import { z } from 'zod'
import { id } from '../../packages/contracts/commands.ts'
import type { Requirement, Task } from '../../packages/contracts/model.ts'
import {
  affectedTaskIds,
  type ReworkImpact,
  type CompletionProof,
} from '../../packages/contracts/rework.ts'
import { digest } from './config.ts'
import { actor, type Context } from './context.ts'
import { requireThat, notFound } from './errors.ts'

const completionPrefix = (task: Task) => task.id + ' · ' + task.title + ' · '

// The enclosing command transaction rolls the audit event back if saving the task fails.
export function finishTask(ctx: Context, item: Requirement, task: Task, evidence: string) {
  const { store, project } = ctx
  task.status = 'done'
  task.evidence = evidence
  task.completedBy = actor(ctx.member)
  task.completionSequence = store.event(project.id, task.completedBy, {
    type: 'task.move',
    subject: item.id,
    requirement: item.id,
    note: completionPrefix(task) + evidence,
  }).seq
  const saved = store.save(project.id, 'requirement', item)
  return { id: item.id, version: saved.version, requirement: item.id }
}

export function resetTasks(item: Requirement, selected: string[]): ReworkImpact {
  requireThat(new Set(selected).size === selected.length, '请勿重复选择任务')
  const plan = new Map(item.tasks.map((task) => [task.id, task]))
  const tasks = affectedTaskIds(item.tasks, selected).map((id) => {
    const task = plan.get(id)
    requireThat(task, '任务不属于当前需求')
    return task
  })
  const prior = tasks.map((task) => ({
    id: task.id,
    owner: task.owner,
    status: task.status,
    completedBy: task.completedBy?.id,
    sequence: task.completedBy && task.evidence ? task.completionSequence : undefined,
    evidenceSha256: task.evidence ? digest(task.evidence) : undefined,
  }))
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

const locator = z.object({
  id,
  task: id,
  revision: z
    .string()
    .regex(/^[1-9][0-9]{0,15}$/)
    .transform(Number)
    .pipe(z.int().positive()),
})

// The client identifies an impact, never an arbitrary audit row.
export function readReworkProof({ store, project }: Context, params: unknown): CompletionProof {
  const { id, revision, task } = locator.parse(params)
  const item = store.get(project.id, 'requirement', id)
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
  if (
    !target ||
    rework?.revision !== revision ||
    previous?.status !== 'done' ||
    !previous.sequence ||
    !previous.completedBy ||
    !previous.evidenceSha256
  )
    notFound()
  const row = store.db
    .prepare(
      "SELECT at,note,json_extract(actor,'$.name') AS name FROM audit WHERE seq=? AND project=? AND requirement=? AND subject=? AND type='task.move' AND json_extract(actor,'$.id')=?",
    )
    .get(previous.sequence, project.id, id, id, previous.completedBy)
  const prefix = completionPrefix(target)
  if (
    !row ||
    typeof row.note !== 'string' ||
    !row.note.startsWith(prefix) ||
    typeof row.name !== 'string' ||
    typeof row.at !== 'string'
  )
    notFound()
  const evidence = row.note.slice(prefix.length)
  if (digest(evidence) !== previous.evidenceSha256) notFound()
  return {
    sequence: previous.sequence,
    actor: { id: previous.completedBy, name: row.name },
    at: row.at,
    evidence,
  }
}
