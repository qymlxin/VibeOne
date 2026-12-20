import { z } from 'zod'
import type { WorkloadSummary } from './workload.ts'
import { maxDependencyLinks } from './dependencies.ts'
import { stages, type RecordBase } from './model.ts'
import {
  iterationGoalLength,
  iterationNameLength,
  iterationNoteLength,
  iterationPageSize,
  maxIterationScope,
  maxOpenIterations,
} from './iteration-limits.ts'

const date = z.iso.date().refine((day) => day >= '0001-01-01')
const text = (size: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(size)
    .regex(/^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+$/)
const count = z.int().min(0).max(maxIterationScope)
const key = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/)
const status = z.enum(['open', 'closed'])
const label = text(iterationNameLength).refine((s) => !/[\r\n]/.test(s))
export const iterationNote = text(iterationNoteLength)
const fields = { name: label, goal: text(iterationGoalLength), start: date, end: date }
export const iterationDefinition = z.strictObject(fields).refine((s) => s.start <= s.end)
const offset = z.coerce.number().int().min(0).max(1_000_000).default(0)
export const iterationQuery = z.strictObject({ status: status.default('open'), offset })
export const backlogQuery = z.strictObject({ q: z.string().trim().max(180).default(''), offset })
const summary = z.strictObject({
  ...fields,
  id: z.uuid(),
  version: z.int().positive(),
  status,
  total: count,
  delivered: count,
})
const choice = z.strictObject({
  id: key,
  version: z.int().positive(),
  title: z.string(),
  owner: key,
  ownerName: z.string(),
  stage: z.enum(stages),
  priority: z.int().min(0).max(3),
  due: z.iso.date().optional(),
})
const risk = z.enum([
  'prerequisite',
  'owner',
  'questions',
  'prototype',
  'design',
  'build',
  'acceptance',
  'release',
  'receipt',
  'observation',
])
const row = choice.extend({
  risks: z.array(risk),
  waiting: z.array(key).min(1).max(maxDependencyLinks).optional(),
  late: z.boolean(),
})
const rows = z.array(row).max(maxIterationScope)
const closed = z.strictObject({
  at: z.iso.datetime(),
  by: z.strictObject({ id: key, name: z.string() }),
  reason: iterationNote,
  destination: z.strictObject({ id: z.uuid(), name: label }).optional(),
})
const page = { offset: z.int().nonnegative(), total: z.int().nonnegative() }
export const iterationList = z.strictObject({
  ...page,
  today: date,
  openCount: z.int().min(0).max(maxOpenIterations),
  closedCount: z.int().nonnegative(),
  items: z.array(summary).max(iterationPageSize),
})
export const iterationBacklog = z.strictObject({
  ...page,
  items: z.array(choice).max(iterationPageSize),
})
const tasks = z.int().nonnegative()
const workload = z.strictObject({
  open: tasks,
  ready: tasks,
  doing: tasks,
  waiting: tasks,
  planned: tasks,
  held: tasks,
  handover: tasks,
  people: tasks,
  over: tasks,
  unsplit: tasks,
  stamp: z.string().regex(/^[a-f0-9]{64}$/),
})
export const iterationReport = z.strictObject({
  workload: workload.optional(),
  today: date,
  plan: summary,
  rows,
  targets: z.array(summary).max(maxOpenIterations),
  closed: closed.optional(),
  snapshot: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
})

export type Risk = z.infer<typeof risk>
export type IterationRow = z.infer<typeof row>
export type IterationList = z.infer<typeof iterationList>
export type IterationSummary = z.infer<typeof summary>
export type IterationReport = z.infer<typeof iterationReport>
export type Backlog = z.infer<typeof iterationBacklog>
export type Iteration = RecordBase &
  z.infer<typeof iterationDefinition> & {
    items: string[]
    limits?: { owner: string; limit: number }[]
  } & (
    | { status: 'open' }
    | {
        status: 'closed'
        closed: z.infer<typeof closed>
        rows: IterationRow[]
        workload?: WorkloadSummary
      }
  )
