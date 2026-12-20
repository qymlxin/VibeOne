import { z } from 'zod'
import { analystBrief, design, id, line, plan, text, narrative, screenList } from './commands.ts'
import { engines, roles, taskRoles, type Role } from './model.ts'

const token = z.string().min(32).max(128)
export const poll = z.strictObject({
  instance: id,
  readOnly: z.boolean().optional(),
  engines: z.array(z.enum(engines)).min(1).max(2),
})
export const objectId = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)
export const checkpoint = z
  .strictObject({ base: objectId, tree: objectId, files: z.number().int().nonnegative() })
  .refine((c) => c.base.length === c.tree.length)
export const order = z.strictObject({
  expected: checkpoint.optional(),
  project: z.string().regex(/^[A-Z][A-Z0-9]{1,11}$/),
  requirement: z.string().regex(/^[A-Z][A-Z0-9]{1,11}-[1-9][0-9]*$/),
  id: z.uuid(),
  role: z.enum(roles),
  engine: z.enum(engines),
  prompt: z.string().min(1).max(110000),
  lease: token,
})
export const step = z.strictObject({
  tag: z.enum(['start', 'read', 'edit', 'command', 'message', 'other']),
  text: z.string().min(1).max(180),
})
const lease = z.strictObject({ id: z.uuid(), lease: token, steps: z.array(step).max(30) })
export const beat = lease
const cases = z
  .array(
    z.strictObject({
      criterion: z.int().min(0).max(29),
      title: line,
      steps: z.array(line).min(1).max(8),
      expected: z.string().trim().min(1).max(480),
    }),
  )
  .min(1)
  .max(30)
export const outcome = z.strictObject({
  cases: cases.optional(),
  checkpoint,
  summary: text,
  design: design.optional(),
  plan: plan.optional(),
  brief: analystBrief.optional(),
  changes: z.array(z.string().max(400)).max(200).optional(),
  diff: z.string().max(64000).optional(),
  usage: z
    .strictObject({ input: z.number().int().nonnegative(), output: z.number().int().nonnegative() })
    .optional(),
})
export const finish = lease.extend({
  completion: z.discriminatedUnion('status', [
    z.strictObject({ status: z.literal('succeeded'), result: outcome }),
    z.strictObject({
      status: z.literal('failed'),
      error: z.enum([
        'sdk_error',
        'invalid_output',
        'workspace_error',
        'checkout_changed',
        'timeout',
        'cancelled',
        'credentials',
        'interrupted',
      ]),
    }),
  ]),
})
export type Progress = z.infer<typeof step>
export type Completion = z.infer<typeof finish>['completion']
export type Heartbeat = z.infer<typeof beat>
export type Finish = z.infer<typeof finish>

export function expectedOutput(role: Role) {
  if (role === 'qa') return z.strictObject({ summary: text, cases })
  if (role === 'analyst') return z.strictObject({ summary: text, brief: analystBrief })
  if (role === 'planner') return z.strictObject({ summary: text, plan })
  if (role === 'designer')
    return z.strictObject({ summary: text, design: narrative.extend({ screens: screenList }) })
  if (role === 'architect') return z.strictObject({ summary: text, design: narrative })
  return z.strictObject({ summary: text })
}

// Both SDKs accept the common subset of JSON Schema. Apply stricter limits after decoding.
const string = { type: 'string' }
const array = (items: unknown) => ({ type: 'array', items })
const object = (properties: Record<string, unknown>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
})
export function outputSchema(role: Role) {
  const properties: Record<string, unknown> = { summary: string }
  if (role === 'qa')
    properties.cases = array(
      object({
        criterion: { type: 'integer' },
        title: string,
        steps: array(string),
        expected: string,
      }),
    )
  if (role === 'analyst')
    properties.brief = object({
      title: string,
      description: string,
      criteria: array(string),
      questions: array(string),
    })
  const description = { solution: string, validation: string, risks: string }
  if (role === 'architect') properties.design = object(description)
  if (role === 'designer')
    properties.design = object({
      ...description,
      screens: array(
        object({
          title: string,
          caption: string,
          kind: { type: 'string', enum: ['list', 'form', 'summary'] },
          fields: array(object({ label: string, value: string })),
          action: string,
          empty: string,
          error: string,
        }),
      ),
    })
  if (role === 'planner')
    properties.plan = array(
      object({
        title: string,
        role: { type: 'string', enum: [...taskRoles] },
        after: array({ type: 'integer' }),
      }),
    )
  return object(properties)
}
