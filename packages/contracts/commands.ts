import { z } from 'zod'
import { logKinds, actionLimit } from './incident-review.ts'
import { dependencyReasonLimit } from './dependencies.ts'
import { handover } from './ownership.ts'
import { notificationCommands } from './notifications.ts'
import { replyRef } from './source-replies.ts'
import { ticketCommit } from './ticket-imports.ts'
import { iterationDefinition, iterationNote } from './iterations.ts'
import { maxReference, workloadReasonLimit } from './workload.ts'
import { maxIterationScope } from './iteration-limits.ts'
import { clarifyingMax } from './clarifications.ts'
import { modes, widths } from './screens.ts'
import { taskRoles, roles, engines, tracks } from './model.ts'

export const idempotencyKey = z.string().regex(/^[A-Za-z0-9_-]{8,128}$/)
export const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/)
export const line = z
  .string()
  .trim()
  .min(1)
  .max(180)
  .refine((text) => !/[\r\n\u0000]/.test(text))
export const text = z.string().trim().min(1).max(12000)
export const note = z.string().trim().min(1).max(2400)
export const brief = z.strictObject({
  title: line,
  description: text,
  criteria: z.array(note).min(1).max(30),
})
const question = z
  .string()
  .trim()
  .min(1)
  .max(480)
  .regex(/^[^\n\r\u0000]+$/)
export const questions = z.array(question).max(clarifyingMax)
export const analystBrief = brief.extend({ questions: questions.optional() })
export const definition = brief.extend({
  priority: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  owner: id,
  due: z.iso.date().optional(),
})
const copy = (max: number) => line.max(max)
export const screenSpec = z.strictObject({
  title: copy(64),
  caption: copy(160),
  kind: z.enum(['list', 'form', 'summary']),
  fields: z
    .array(z.strictObject({ label: copy(48), value: copy(120) }))
    .min(1)
    .max(8),
  action: copy(32),
  empty: copy(120),
  error: copy(120),
})
export const screenList = z.array(screenSpec).max(6)
const report = z.strictObject({
  checked: z.int().min(1).max(48),
  navigated: z.boolean(),
  retried: z.boolean(),
  issues: z
    .array(
      z.strictObject({
        index: z.int().min(0).max(5),
        width: z.literal(widths),
        mode: z.enum(modes),
      }),
    )
    .max(48),
})
export const narrative = z.strictObject({ solution: text, validation: text, risks: text })
export const design = narrative.extend({ screens: screenList.optional() })
const unique = (values: (number | string)[]) => values.length === new Set(values).size
export const selection = z.array(id).min(1).max(30).refine(unique)
export const revision = z.strictObject({ id, version: z.number().int().positive() })
const dependency = revision.extend({
  revision: z.int().nonnegative(),
  upstream: revision,
  reason: z
    .string()
    .trim()
    .min(1)
    .max(dependencyReasonLimit)
    .regex(/^[^\u0000-\u001f\u007f-\u009f\u2028\u2029]+$/u),
})
const dependencies = [
  dependency.extend({ type: z.literal('requirement.dependencyAdd') }),
  dependency.extend({
    type: z.literal('requirement.dependencyRemove'),
    relation: revision.extend({ id: z.uuid() }),
  }),
] as const
export type DependencyCommand = z.infer<(typeof dependencies)[number]>
const withdrawalReason = z
  .string()
  .trim()
  .min(1)
  .max(480)
  .regex(/^[^\u0000-\u001f\u007f-\u009f\u2028\u2029]+$/u)
const withdrawal = [
  revision.extend({
    type: z.literal('requirement.withdraw'),
    iteration: revision.nullable(),
    reason: withdrawalReason,
  }),
  revision.extend({ type: z.literal('requirement.restore'), reason: withdrawalReason }),
] as const
export type WithdrawalCommand = z.infer<(typeof withdrawal)[number]>
const create = z.strictObject({
  type: z.literal('requirement.create'),
  draft: z.uuidv4().optional(),
  follows: revision.extend({ reason: line, reply: replyRef.optional() }).optional(),
  questions: questions.optional(),
  value: definition,
  items: z.array(id).max(30).refine(unique),
})
const intake = [
  z.strictObject({
    type: z.literal('intake.add'),
    text,
    author: line.optional(),
    origin: line.optional(),
  }),
  z.strictObject({ type: z.literal('intake.dismiss'), items: selection, reason: note }),
  z.strictObject({ type: z.literal('intake.restore'), items: selection }),
  replyRef.extend({
    type: z.literal('intake.dismissReply'),
    reason: z.string().trim().min(1).max(1200),
  }),
  revision.extend({ type: z.literal('intake.discardDraft') }),
  revision.extend({ type: z.literal('intake.link'), items: selection }),
] as const
export const criterionIndices = z.array(z.int().min(0).max(29)).max(30).refine(unique)
export const taskInput = z.strictObject({
  title: line,
  role: z.enum(taskRoles),
  owner: id,
  dependencies: z.array(id).max(50).refine(unique),
  criterionIndices: criterionIndices.optional(),
})
const suggestion = z.strictObject({
  title: line,
  role: z.enum(taskRoles),
  after: z.array(z.number().int().min(0).max(29)).max(29),
})
export const plan = z
  .array(suggestion)
  .min(1)
  .max(30)
  .superRefine((tasks, ctx) => {
    tasks.forEach((t, index) => {
      if (t.after.some((n) => n >= index) || new Set(t.after).size !== t.after.length)
        ctx.addIssue({
          code: 'custom',
          path: [index, 'after'],
          message: 'Only earlier tasks may be dependencies',
        })
    })
  })
const assignments = { owner: id.optional(), owners: z.array(id).min(1).max(30).optional() }
const oneAssignment = ({ owner, owners }: { owner?: string; owners?: string[] }) =>
  !!owner !== !!owners
const findingText = z
  .string()
  .trim()
  .min(1)
  .max(600)
  .regex(/^[^\u0000]+$/)
// Validate raw input before trimming so control characters at either end cannot disappear.
// Keep this separate from generic notes and SDK output.
const proofText = z
  .string()
  .regex(/^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]+$/)
  .refine((text) => !/[\ud800-\udfff]/u.test(text))
  .trim()
  .min(1)
  .max(2400)
  .regex(/\S/)
  .refine((text) => /[^\p{White_Space}\p{Cf}\p{Default_Ignorable_Code_Point}]/u.test(text))
  .describe(
    'Use valid Unicode with visible text. Whitespace, formatting and default-ignorable characters alone are rejected.',
  )
const work = [
  revision.extend({
    type: z.literal('requirement.update'),
    value: definition,
    questions: questions.optional(),
  }),
  revision.extend({ type: z.literal('requirement.ask'), question }),
  revision.extend({
    type: z.literal('requirement.answer'),
    reply: replyRef.optional(),
    questionId: id,
    outcome: z.enum(['answered', 'excluded', 'reopened']),
    note: z.string().trim().min(1).max(1200),
  }),
  revision.extend({ type: z.literal('requirement.confirm') }),
  revision.extend({ type: z.literal('design.save'), value: design }),
  revision.extend({
    type: z.literal('design.verify'),
    designRevision: z.int().positive(),
    report,
    verdict: z.enum(['pass', 'changes']),
    notes: note,
  }),
  revision
    .extend({ type: z.literal('proposal.adopt'), run: id, value: design, ...assignments })
    .refine(oneAssignment),
  revision.extend({ type: z.literal('task.save'), taskId: id.optional(), value: taskInput }),
  revision.extend({ type: z.literal('task.remove'), taskId: id }),
  revision
    .extend({ type: z.literal('task.import'), items: plan, ...assignments })
    .refine(oneAssignment)
    .refine((c) => !c.owners || c.owners.length === c.items.length),
  revision.extend({ type: z.literal('task.reassign'), taskId: id, owner: id, reason: note }),
  revision.extend({
    type: z.literal('task.move'),
    taskId: id,
    status: z.enum(['todo', 'doing', 'done']),
    evidence: proofText.optional(),
  }),
  revision.extend({
    type: z.literal('review.submit'),
    evidence: proofText.optional(),
    build: id.optional(),
  }),
  revision.extend({
    type: z.literal('review.open'),
    anchor: z
      .string()
      .max(140)
      .regex(
        /^(solution|validation|risks|change|build|(?:screen|criterion):(?:0|[1-9][0-9]?)|task:[A-Za-z0-9][A-Za-z0-9_-]{0,127})$/,
      ),
    note: findingText,
  }),
  revision.extend({
    type: z.literal('review.respond'),
    finding: id,
    action: z.enum(['reply', 'resolve', 'reopen']),
    note: findingText,
  }),
  revision.extend({
    type: z.literal('review.check'),
    criterion: z.int().min(0).max(29),
    verdict: z.enum(['passed', 'failed', 'blocked']),
    evidence: proofText,
  }),
  revision.extend({
    type: z.literal('review.decide'),
    outcome: z.enum(['approve', 'return']),
    reason: proofText,
    reopened: z.array(id).max(100).refine(unique).optional(),
  }),
] as const
const collaboration = [
  z.strictObject({ type: z.literal('comment.add'), id, text: note }),
  z.strictObject({ type: z.literal('favorite.set'), id, active: z.boolean() }),
  revision.extend({
    type: z.literal('run.queue'),
    incident: revision.optional(),
    runtime: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
    role: z.enum(roles),
    taskId: id.optional(),
    engine: z.enum(engines),
    instruction: note.optional(),
  }),
  revision.extend({
    type: z.literal('run.sequence'),
    track: z.enum(tracks),
    taskId: id.optional(),
    engine: z.enum(engines),
    instruction: note.optional(),
  }),
  z.strictObject({ type: z.literal('run.cancel'), id }),
] as const
const monitorKey = z.string().regex(/^[a-f0-9]{64}$/)
const caseText = z
  .string()
  .trim()
  .min(1)
  .max(1200)
  .regex(/^[^\u0000]+$/)
const incidentNote = z
  .string()
  .trim()
  .min(1)
  .max(480)
  .regex(/^[^\u0000]+$/)
const operations = [
  revision.extend({
    type: z.literal('monitor.pause'),
    fingerprint: monitorKey,
    minutes: z.literal([15, 30, 60, 120, 480]),
    reason: z.string().trim().min(1).max(240),
  }),
  revision.extend({ type: z.literal('monitor.resume'), fingerprint: monitorKey }),
  revision.extend({
    type: z.literal('release.plan'),
    preview: id.optional(),
    environment: id,
    artifact: line,
    fallback: line,
    strategy: note,
  }),
  revision.extend({
    type: z.literal('release.decide'),
    outcome: z.enum(['approve', 'return']),
    reason: note,
  }),
  revision.extend({
    type: z.literal('release.supplement'),
    attempt: z.uuid(),
    resource: id,
    resourceRevision: monitorKey,
    reason: note,
  }),
  revision.extend({ type: z.literal('release.rework'), reason: note }),
  revision.extend({ type: z.literal('release.dispatch') }),
  revision.extend({ type: z.literal('release.rollback'), reason: note }),
  revision.extend({
    type: z.literal('release.receipt'),
    attempt: id,
    success: z.boolean(),
    evidence: note,
  }),
  revision.extend({ type: z.literal('release.promote'), nextEnvironment: id, evidence: note }),
  revision.extend({ type: z.literal('release.close'), evidence: note }),
  z.strictObject({
    type: z.literal('incident.report'),
    title: line,
    detail: note,
    severity: z.enum(['critical', 'warning', 'info']),
    requirement: id.optional(),
    resource: id.optional(),
  }),
  revision.extend({ type: z.literal('incident.acknowledge') }),
  revision.extend({ type: z.literal('incident.log'), kind: z.enum(logKinds), note: incidentNote }),
  revision.extend({ type: z.literal('incident.handover'), to: id, note: incidentNote }),
  revision.extend({ type: z.literal('incident.resolve'), resolution: note }),
  revision.extend({
    type: z.literal('incident.review'),
    impact: caseText,
    causeStatus: z.enum(['confirmed', 'investigating']),
    cause: caseText,
    recovery: caseText,
    reason: incidentNote.optional(),
    noAction: incidentNote.optional(),
    actions: z
      .array(z.strictObject({ title: copy(160), owner: id, due: z.iso.date() }))
      .max(actionLimit),
  }),
  revision.extend({
    type: z.literal('incident.action'),
    action: id,
    note: incidentNote,
    change: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('assign'), owner: id, due: z.iso.date() }),
      z.strictObject({ kind: z.enum(['report', 'verify', 'waive', 'reopen']) }),
    ]),
  }),
  revision.extend({
    type: z.literal('incident.followUp'),
    content: z.literal('actions').optional(),
  }),
  revision.extend({ type: z.literal('incident.link'), requirement: id }),
] as const
const target = z.union([z.literal('backlog'), revision])
const iterations = [
  z.strictObject({ type: z.literal('iteration.create'), value: iterationDefinition }),
  revision.extend({ type: z.literal('iteration.update'), value: iterationDefinition }),
  revision.extend({
    type: z.literal('iteration.capacity'),
    owner: id,
    limit: z.int().min(0).max(maxReference).nullable(),
    stamp: z.string().regex(/^[a-f0-9]{64}$/),
    reason: z
      .string()
      .trim()
      .min(1)
      .max(workloadReasonLimit)
      .regex(/^[^\u0000-\u001f\u007f-\u009f\u2028\u2029]+$/u),
  }),
  revision.extend({
    type: z.literal('iteration.add'),
    items: z
      .array(revision)
      .min(1)
      .max(maxIterationScope)
      .refine((items) => unique(items.map((item) => item.id))),
  }),
  revision.extend({
    type: z.literal('iteration.move'),
    item: revision,
    destination: target,
    reason: iterationNote,
  }),
  revision.extend({
    type: z.literal('iteration.close'),
    snapshot: z.string().regex(/^[a-f0-9]{64}$/),
    destination: target.optional(),
    reason: iterationNote,
  }),
] as const
export const command = z.discriminatedUnion('type', [
  create,
  ticketCommit,
  handover,
  ...dependencies,
  ...withdrawal,
  ...intake,
  ...work,
  ...collaboration,
  ...operations,
  ...iterations,
  ...notificationCommands,
])
export type Command = z.infer<typeof command>
export type IterationCommand = z.infer<(typeof iterations)[number]>
export type IntakeCommand = z.infer<(typeof intake)[number]> | z.infer<typeof create>
export type WorkCommand = z.infer<(typeof work)[number]>
export type RunCommand = Extract<Command, { type: 'run.queue' | 'run.sequence' | 'run.cancel' }>
export type ReleaseCommand = Extract<Command, { type: `release.${string}` }>
export type MonitorCommand = Extract<Command, { type: 'monitor.pause' | 'monitor.resume' }>
export type IncidentCommand = Extract<Command, { type: `incident.${string}` }>
export interface Applied {
  id: string
  version?: number
  requirement?: string
}
