// Keep browser rendering independent of the tooling used to describe the wire contract.
import { z } from 'zod'
import {
  actionLimit,
  historyLimit,
  logKinds,
  reviewLimit,
  updateLimit,
  type IncidentSnapshot,
} from './incident-review.ts'
const label = z.string()
const positive = z.int().positive()
const at = z.iso.datetime()
const person = z.strictObject({ id: label, name: label })
const due = z.iso.date()
const owner = { owner: person, due }
const meta = { actor: person, at }
const entry = { ...meta, note: label }
const progress = z.strictObject({
  revision: positive,
  pending: z.int().nonnegative(),
  owners: z.array(label).max(actionLimit),
  actions: z.int().nonnegative(),
  due: due.optional(),
})
const incident = z.strictObject({
  id: label,
  version: positive,
  createdAt: at,
  updatedAt: at,
  requirement: label.optional(),
  resource: label.optional(),
  environment: label.optional(),
  intake: label.optional(),
  origin: z.enum(['manual', 'alertmanager', 'monitor']),
  severity: z.enum(['critical', 'warning', 'info']),
  title: label,
  detail: label,
  status: z.enum(['open', 'acknowledged', 'resolved']),
  coordinator: person.optional(),
  logCount: z.int().nonnegative().optional(),
  review: progress.optional(),
  acknowledgedBy: person.optional(),
  acknowledgedAt: at.optional(),
  resolvedBy: person.optional(),
  resolvedAt: at.optional(),
  resolution: label.optional(),
})
const change = z.discriminatedUnion('kind', [
  z.strictObject({ ...entry, kind: z.literal('assign'), ...owner }),
  z.strictObject({ ...entry, kind: z.enum(['report', 'verify', 'waive', 'reopen']) }),
])
const action = z.strictObject({
  id: label,
  title: label,
  initial: z.strictObject(owner),
  ...owner,
  status: z.enum(['open', 'verified', 'waived']),
  history: z.array(change).max(historyLimit),
})
const update = z.discriminatedUnion('kind', [
  z.strictObject({ ...entry, kind: z.enum(logKinds) }),
  z.strictObject({ ...entry, kind: z.literal('handover'), to: person }),
])
const review = z.strictObject({
  ...meta,
  revision: positive,
  impact: label,
  causeStatus: z.enum(['confirmed', 'investigating']),
  cause: label,
  recovery: label,
  added: z.array(label).max(actionLimit),
  noAction: label.optional(),
  reason: label.optional(),
})
export const incidentResponse = z.strictObject({
  incident,
  updates: z.array(update).max(updateLimit),
  actions: z.array(action).max(actionLimit),
  reviews: z.array(review).max(reviewLimit),
}) satisfies z.ZodType<IncidentSnapshot>
