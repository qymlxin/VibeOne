import { z } from 'zod'

const positive = z.int().positive()
const number = '[1-9][0-9]{0,15}'
export const auditCursor = z.string().regex(/^(0|[1-9][0-9]{0,15}\.[0-9a-f]{64})$/)
const position = z
  .string()
  .regex(new RegExp('^(?:0|' + number + '(?:\\.[0-9a-f]{64})?)$'))
  .refine((s) => Number.isSafeInteger(Number(s.split('.')[0])))
export const auditQuery = z
  .strictObject({
    after: position.optional(),
    through: auditCursor.optional(),
    tail: z.literal('1').optional(),
    limit: z
      .string()
      .regex(/^(?:[1-9][0-9]?|[1-4][0-9]{2}|500)$/)
      .optional(),
  })
  .refine((q) => !q.tail || (q.after === undefined && q.through === undefined))
export const auditEvent = z.strictObject({
  specversion: z.literal('1.0'),
  id: z.string().min(1).max(64),
  source: z.string().regex(/^\/vibeone\/projects\/[A-Z][A-Z0-9]{1,11}$/),
  type: z.string().regex(/^io\.vibeone\.[a-zA-Z0-9._-]{1,128}$/),
  subject: z.string().min(1).max(256),
  time: z.iso.datetime(),
  datacontenttype: z.literal('application/json'),
  data: z.strictObject({
    actor: z.string().min(1).max(128),
    requirement: z.string().min(1).max(128).optional(),
    sequence: positive,
  }),
})
export const auditBatch = z.strictObject({
  format: z.literal(1),
  project: z.string().regex(/^[A-Z][A-Z0-9]{1,11}$/),
  captured: z.iso.datetime(),
  end: z.int().nonnegative(),
  through: auditCursor,
  cursor: auditCursor,
  more: z.boolean(),
  prior: z.boolean(),
  events: z.array(auditEvent).max(500),
})
export type AuditBatch = z.infer<typeof auditBatch>
export type AuditRecord = z.infer<typeof auditEvent>
