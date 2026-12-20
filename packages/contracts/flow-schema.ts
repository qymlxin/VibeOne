import { z } from 'zod'
import { pageSize, queues, scopes, type FlowReport } from './flow.ts'
import { stages } from './model.ts'
import { usageDates, usageWindows } from './usage.ts'

const stage = z.enum(stages).exclude(['done'])
const scope = z.enum(scopes)
const number = z.int().nonnegative()
const time = z.iso.datetime()
const revision = z.string().regex(/^[0-9a-f]{64}$/)
const queue = z.enum(queues)
export const flowQuery = z
  .strictObject({
    days: z.enum(['7', '30', '90']).default('30'),
    scope: scope.default('delivery'),
    stage: stage.optional(),
    offset: z
      .string()
      .regex(/^(?:0|[1-9][0-9]{0,6})$/)
      .default('0'),
    revision: revision.optional(),
  })
  .refine(
    (q) =>
      (!q.stage || queue.safeParse(q.scope).success) &&
      +q.offset <= 1_000_000 &&
      +q.offset % pageSize === 0 &&
      (!+q.offset || q.revision !== undefined),
  )

const interval = z
  .strictObject({
    total: number,
    missing: number,
    medianMs: z.number().nonnegative().nullable(),
    p90Ms: number.nullable(),
  })
  .refine(
    (r) =>
      r.missing <= r.total &&
      (r.missing === r.total
        ? r.medianMs === null && r.p90Ms === null
        : r.medianMs !== null && r.p90Ms !== null && r.p90Ms >= r.medianMs),
  )
const dispatch = z.strictObject({ succeeded: number, failed: number, unconfirmed: number })
const backlog = z
  .strictObject({ stage, backlog: number, overdue: number, blocked: number })
  .refine((row) => row.overdue <= row.backlog && row.blocked <= row.backlog)
const requirement = z.string().regex(/^[A-Z][A-Z0-9]{1,11}-[1-9][0-9]{0,15}$/)
const incident = z.union([z.uuidv4(), z.string().regex(/^[0-9a-f]{64}$/)])
const duration = z
  .strictObject({
    id: z.union([requirement, incident]),
    at: time,
    start: time,
    elapsedMs: number,
    state: z.enum(['delivered', 'resolved']),
  })
  .refine((row) => Date.parse(row.at) - Date.parse(row.start) === row.elapsedMs)
const evidence = z.union([
  duration,
  z.strictObject({ id: z.union([requirement, incident]), at: time, state: z.literal('missing') }),
  z.strictObject({
    id: requirement,
    at: time,
    state: z.enum(['succeeded', 'failed', 'unconfirmed']),
    attempt: z.uuidv4(),
  }),
  z.strictObject({
    id: requirement,
    at: time,
    state: stage,
    blocked: z.boolean(),
    overdue: z.boolean(),
  }),
  z.strictObject({ id: incident, at: time, state: z.enum(['open', 'acknowledged']) }),
])
export const flowReport = z
  .strictObject({
    format: z.literal('io.vibeone.project-flow.v1'),
    project: z.string().regex(/^[A-Z][A-Z0-9]{1,11}$/),
    demo: z.boolean(),
    captured: time,
    from: time,
    days: z.literal(usageWindows),
    revision,
    delivery: interval,
    recovery: interval,
    deploy: dispatch,
    rollback: dispatch,
    active: number,
    stages: z.array(backlog).length(stages.length - 1),
    page: z.strictObject({
      scope,
      stage: stage.optional(),
      offset: number,
      total: number,
      items: z.array(evidence).max(pageSize),
    }),
  })
  .refine((data) => {
    const { page } = data
    if (
      data.from !== usageDates(data.captured, data.days)[0] + 'T00:00:00.000Z' ||
      data.stages.some((row, i) => row.stage !== stages[i]) ||
      page.items.length !== Math.min(pageSize, Math.max(0, page.total - page.offset))
    )
      return false
    const events = page.scope === 'active' || page.scope === 'recovery'
    return page.items.every((row) =>
      events ? incident.safeParse(row.id).success : row.id.startsWith(data.project + '-'),
    )
  }) satisfies z.ZodType<FlowReport>
