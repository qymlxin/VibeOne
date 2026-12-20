import { isUtf8 } from 'node:buffer'
import { z } from 'zod'
import { id } from '../../packages/contracts/commands.ts'
import type { Requirement, Task } from '../../packages/contracts/model.ts'
import type { TaskCheckpoint, CompletionProof } from '../../packages/contracts/task-proof.ts'
import { digest } from './config.ts'
import { actor, type Context } from './context.ts'
import { notFound } from './errors.ts'
import { auditEntry, auditFields } from './store.ts'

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

export function taskCheckpoint(task: Task): TaskCheckpoint {
  return {
    id: task.id,
    owner: task.owner,
    status: task.status,
    completedBy: task.completedBy?.id,
    sequence: task.completedBy && task.evidence ? task.completionSequence : undefined,
    evidenceSha256: task.evidence ? digest(task.evidence) : undefined,
  }
}

export const proofLocator = z.object({
  id,
  task: id,
  revision: z
    .string()
    .regex(/^[1-9][0-9]{0,15}$/)
    .transform(Number)
    .pipe(z.int().positive()),
})

// Once the plan is frozen, only an explicit association on that design can create a checkpoint.
export function linkedTaskCheckpoints(item: Requirement) {
  const linked = new Set(
    item.designs
      .at(-1)
      ?.submittedPlan?.filter((t) => t.criterionIndices?.length)
      .map((t) => t.id),
  )
  if (!linked.size) return
  return item.tasks.filter((t) => linked.has(t.id)).map(taskCheckpoint)
}

export function readAcceptanceProof(ctx: Context, params: unknown): CompletionProof {
  const { id, revision, task } = proofLocator.parse(params)
  const item = ctx.store.get(ctx.project.id, 'requirement', id)
  const decision = item.decisions.find((d) => d.stage === 'acceptance' && d.revision === revision)
  const record = decision?.acceptance
  const previous = record?.linkedTasks?.find((t) => t.id === task)
  const target = item.designs
    .find((d) => d.revision === decision?.designRevision)
    ?.submittedPlan?.find((t) => t.id === task)
  if (!record || !target?.criterionIndices?.some((i) => i >= 0 && i < record.criteria.length))
    notFound()
  return readRecordedProof(ctx, id, target, previous)
}

export function readRecordedProof(
  { store, project }: Context,
  id: string,
  target?: Task,
  previous?: TaskCheckpoint,
): CompletionProof {
  if (
    !target ||
    previous?.id !== target.id ||
    previous?.status !== 'done' ||
    !previous.sequence ||
    !previous.completedBy ||
    !previous.evidenceSha256
  )
    notFound()
  const row = store.db
    .prepare(
      'SELECT ' +
        auditFields +
        " FROM audit WHERE seq=? AND project=? AND requirement=? AND subject=? AND type='task.move' AND json_extract(actor,'$.id')=?",
    )
    .get(previous.sequence, project.id, id, id, previous.completedBy)
  if (!row || !(row.note instanceof Uint8Array) || !isUtf8(row.note) || typeof row.at !== 'string')
    notFound()
  const event = auditEntry(row)
  const prefix = completionPrefix(target)
  if (
    event.actor?.id !== previous.completedBy ||
    typeof event.actor.name !== 'string' ||
    !event.note.startsWith(prefix)
  )
    notFound()
  const evidence = event.note.slice(prefix.length)
  if (digest(evidence) !== previous.evidenceSha256) notFound()
  return {
    sequence: previous.sequence,
    actor: { id: previous.completedBy, name: event.actor.name },
    at: event.at,
    evidence,
  }
}
