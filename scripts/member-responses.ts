import { z } from 'zod'
import { permissions, stages, taskRoles } from '../packages/contracts/model.ts'
import {
  workloadPageSize,
  taskStates,
  maxReference,
  type WorkloadPage,
} from '../packages/contracts/workload.ts'
import {
  dependencyPageSize,
  type DependencyPeer,
  type DependencyHistory,
} from '../packages/contracts/dependencies.ts'
import type { Page } from '../packages/contracts/views.ts'
import type { DirectoryList, Issued } from '../packages/contracts/members.ts'

const count = z.int().nonnegative()
const positive = z.int().positive()
const label = z.string()
const same = { id: label, name: label }
const at = z.iso.datetime()
const page = { offset: count, total: count }
const stage = z.enum(stages)

const directoryItem = z.strictObject({
  ...same,
  roles: z.array(z.enum(permissions)),
  version: count,
  source: z.enum(['config', 'enterprise', 'local']),
  state: z.enum(['active', 'pending', 'expired', 'disabled']),
  expires: at.optional(),
})
export const directoryList = z.strictObject({
  enabled: z.boolean(),
  items: z.array(directoryItem),
}) satisfies z.ZodType<DirectoryList>
export const issued = z.union([
  z.strictObject({ id: label }),
  z.strictObject({
    id: label,
    code: label.describe('One-time invitation code. Keep private.'),
    expires: at,
  }),
]) satisfies z.ZodType<Issued>
const member = z.strictObject({
  ...same,
  eligible: z.boolean(),
  open: count,
  ready: count,
  doing: count,
  waiting: count,
  planned: count,
  held: count,
  handover: count,
  limit: count.max(maxReference).optional(),
})
const task = z.strictObject({
  id: label,
  title: label,
  role: z.enum(taskRoles),
  owner: label,
  ownerName: label,
  state: z.enum(taskStates),
  handover: z.boolean(),
  locked: z.boolean(),
  firstPending: label.optional(),
})
const row = z.strictObject({ requirement: label, title: label, stage, task: task.optional() })
const workload = { ...page, stamp: z.string().regex(/^[a-f0-9]{64}$/) }
export const workloadResponse = z.discriminatedUnion('view', [
  z.strictObject({
    ...workload,
    view: z.literal('members'),
    items: z.array(member).max(workloadPageSize),
  }),
  z.strictObject({
    ...workload,
    view: z.literal('tasks'),
    items: z.array(row).max(workloadPageSize),
  }),
]) satisfies z.ZodType<WorkloadPage>
const peer = z.strictObject({
  id: label,
  title: label,
  stage,
  version: positive,
  ownerName: label,
  status: z.literal('withdrawn').optional(),
})
const decision = {
  actor: z.strictObject(same),
  reason: label,
  downstreamVersion: positive,
  upstreamVersion: positive,
}
const entry = z.strictObject({
  ...decision,
  id: label,
  version: positive,
  createdAt: at,
  peer,
  removed: z.strictObject({ ...decision, at }).optional(),
  direction: z.enum(['waiting', 'blocking']),
})
// Empty pages are valid for either view.
export const dependencyResponse = z.union([
  z.strictObject({ ...page, items: z.array(peer).max(dependencyPageSize) }),
  z.strictObject({ ...page, items: z.array(entry).max(dependencyPageSize) }),
]) satisfies z.ZodType<Page<DependencyPeer> | Page<DependencyHistory>>
