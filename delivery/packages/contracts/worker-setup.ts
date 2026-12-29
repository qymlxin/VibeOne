import { z } from 'zod'
import { engines, roles } from './model.ts'

const project = z.string().regex(/^[A-Z][A-Z0-9]{1,11}$/)
const origin = z
  .string()
  .max(512)
  .refine((value) => {
    try {
      const url = new URL(value)
      return (
        url.origin === value &&
        (url.protocol === 'https:' ||
          (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))
      )
    } catch {
      return false
    }
  })
const targets = z
  .array(z.enum(engines))
  .min(1)
  .max(engines.length)
  .refine((items) => new Set(items).size === items.length)
export const workerPlan = z.strictObject({
  format: z.literal('io.vibeone.worker.v1'),
  project,
  origin,
  engines: targets,
  readOnly: z.boolean(),
  demo: z.boolean(),
})
export type WorkerPlan = z.infer<typeof workerPlan>
export const workerAccess = z.strictObject({
  format: z.literal('io.vibeone.worker-access.v1'),
  project,
  origin,
  engines: targets,
  readOnly: z.boolean(),
})
export const workerReport = z.strictObject({
  project,
  origin,
  demo: z.boolean(),
  captured: z.iso.datetime(),
  configured: z.boolean(),
  readOnly: z.boolean(),
  engines: z
    .array(
      z.strictObject({
        engine: z.enum(engines),
        allowed: z.boolean(),
        online: z.boolean(),
        success: z
          .strictObject({
            role: z.enum(roles),
            requirement: z.string().regex(/^[A-Z][A-Z0-9]{1,11}-[1-9][0-9]*$/),
            at: z.iso.datetime(),
          })
          .optional(),
      }),
    )
    .length(engines.length),
})
export type WorkerReport = z.infer<typeof workerReport>
