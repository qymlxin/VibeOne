import { z } from 'zod'

export const notificationLimit = 20
const day = z.iso.date()
const count = z.int().nonnegative()
const id = z.int().positive()
const kind = z.enum([
  'all',
  'assignment',
  'clarification',
  'review',
  'finding',
  'incident',
  'deadline',
  'following',
])
export const notificationQuery = z.strictObject({
  kind: kind.default('all'),
  state: z.enum(['all', 'unread']).default('all'),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
})
const incidentRef = { kind: z.literal('incident'), incident: z.string().min(1) }
const incidentSource = z.discriminatedUnion('event', [
  z.strictObject({ ...incidentRef, event: z.enum(['claim', 'handover', 'review']) }),
  z.strictObject({ ...incidentRef, event: z.literal('verify'), count: id }),
  z.strictObject({ ...incidentRef, event: z.literal('action'), count: id, due: day }),
])
const source = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('assignment'), owner: z.boolean(), tasks: count }),
  z.strictObject({ kind: z.literal('clarification'), count: id }),
  z.strictObject({
    kind: z.literal('finding'),
    stage: z.enum(['review', 'codeReview']),
    count: id,
  }),
  z.strictObject({
    kind: z.literal('review'),
    stage: z.enum(['review', 'codeReview', 'acceptance', 'release', 'rollback']),
    actor: z.string().optional(),
  }),
  z.strictObject({ kind: z.literal('deadline'), due: day, tasks: count }),
  z.strictObject({
    kind: z.literal('following'),
    event: z.string(),
    actor: z.string(),
    sequence: id,
  }),
])
const boundary = { through: count, today: day, stamp: z.string().regex(/^[0-9a-f]{64}$/) }
const base = { id, read: z.boolean(), at: z.iso.datetime(), title: z.string() }
const row = z.union([
  z.strictObject({ ...base, requirement: z.string().min(1), source }),
  z.strictObject({ ...base, requirement: z.string().optional(), source: incidentSource }),
])
export const notificationPage = z.strictObject({
  ...boundary,
  revision: z.string().regex(/^[0-9a-f]{64}$/),
  unread: count,
  all: count,
  total: count,
  offset: count,
  items: z.array(row).max(notificationLimit),
})
export const notificationCommands = [
  z.strictObject({ type: z.literal('notification.read'), ...boundary, id }),
  z.strictObject({ type: z.literal('notification.readAll'), ...boundary }),
] as const
export type NotificationSource = NotificationRow['source']
export type NotificationRow = z.infer<typeof row>
export type NotificationPage = z.infer<typeof notificationPage>
export type NotificationQuery = z.infer<typeof notificationQuery>
export type NotificationCommand = z.infer<(typeof notificationCommands)[number]>
