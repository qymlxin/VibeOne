import { z } from 'zod'
import {
  allowed,
  taskPermissions,
  taskRoles,
  stages,
  type Member,
  type TaskRole,
} from '../../packages/contracts/model.ts'

export const handoverLimit = 30
export const ownershipPageSize = 10
export const coordinator = (member: Member) =>
  allowed(member, 'developer', 'product', 'reviewer', 'operator')
export const canTake = (member: Member, role?: TaskRole) =>
  role ? allowed(member, ...taskPermissions(role)) : coordinator(member)
const key = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/)
export const ownershipQuery = z
  .strictObject({
    requirement: key.optional(),
    member: key.optional(),
    offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  })
  .refine((q) => !(q.member && q.requirement))
export type OwnershipFilter = Pick<z.infer<typeof ownershipQuery>, 'member' | 'requirement'>
const task = z.strictObject({ id: key, title: z.string(), role: z.enum(taskRoles) })
const position = z.strictObject({
  from: key,
  name: z.string().optional(),
  task: task.optional(),
  health: z.enum(['assigned', 'missing', 'role']),
  lock: z.enum(['run', 'dispatch', 'review', 'stage']).optional(),
})
export type Position = z.infer<typeof position>
const version = z.int().positive()
const affected = z.strictObject({
  id: key,
  title: z.string(),
  version,
  stage: z.enum(stages),
  recheck: z.boolean(),
  positions: z.array(position).min(1).max(101),
})
export type Affected = z.infer<typeof affected>
export const ownershipPage = z.strictObject({
  items: z.array(affected).max(ownershipPageSize),
  offset: z.int().nonnegative(),
  total: z.int().nonnegative(),
})
export type OwnershipPage = z.infer<typeof ownershipPage>
const ref = z.strictObject({ id: key, version, taskId: key.optional(), from: key })
export const handover = z.strictObject({
  type: z.literal('requirement.handover'),
  assignments: z
    .array(ref)
    .min(1)
    .max(handoverLimit)
    .refine((a) => new Set(a.map((r) => r.id + '/' + (r.taskId ?? ''))).size === a.length),
  owner: key,
  reason: z
    .string()
    .trim()
    .min(1)
    .max(480)
    .regex(/^[^\u0000-\u001f\u007f]+$/u),
})
export type Handover = z.infer<typeof handover>
