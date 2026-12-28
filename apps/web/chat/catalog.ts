import { z } from 'zod'
const contribution = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,47}$/),
  title: z.string().trim().min(1).max(60),
})
const unique = <T extends { id: string }>(rows: T[]) =>
  new Set(rows.map((r) => r.id)).size === rows.length
export const manifest = z.strictObject({
  id: z
    .string()
    .max(120)
    .regex(/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/),
  name: z.string().trim().min(1).max(64),
  description: z.string().trim().min(1).max(280),
  version: z
    .string()
    .max(40)
    .regex(/^\d+\.\d+\.\d+$/),
  author: z.string().trim().min(1).max(80),
  app: z.literal('app.mjs'),
  permissions: z.tuple([
    z.enum(['selection.read', 'composer.write', 'activity.read', 'storage.local', 'insights.read']),
  ]),
  commands: z.array(contribution).min(1).max(10).refine(unique),
  panels: z.array(contribution).max(8).refine(unique),
})
const bundle = z.strictObject({ manifest, digest: z.string().regex(/^[0-9a-f]{64}$/) })
export const catalog = z.strictObject({
  project: z
    .string()
    .regex(/^[A-Za-z][A-Za-z0-9_-]{0,47}$/)
    .nullable(),
  apps: z
    .array(bundle)
    .max(32)
    .refine((rows) => unique(rows.map((r) => r.manifest))),
})
export type Bundle = z.infer<typeof bundle>
