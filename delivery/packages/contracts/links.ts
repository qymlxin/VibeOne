import { z } from 'zod'
import { id } from './commands.ts'
import { stages } from './model.ts'

export const linkQuery = z.strictObject({
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
})
const relation = z.strictObject({
  id,
  title: z.string(),
  stage: z.enum(stages),
  status: z.literal('withdrawn').optional(),
  direction: z.enum(['origin', 'followUp']),
  via: z.enum(['scope', 'incident']),
  subject: id,
  reason: z.string(),
  originVersion: z.int().positive().optional(),
})
export const linkedRequirements = z.strictObject({
  items: z.array(relation),
  offset: z.int().nonnegative(),
  total: z.int().nonnegative(),
})
export type Relation = z.infer<typeof relation>
