import { z } from 'zod'
import { runtimeKinds, type RuntimeTarget } from '../plugin-sdk/src/runtime.ts'
import { validDigest, packagePattern } from './images.ts'
export { runtimeKinds, type RuntimeTarget }
export const runtimeName = z.string().regex(/^[a-z][a-z0-9_-]{0,62}$/)
export const sha256 = z.string().refine(validDigest)
export const runtimeBinding = z.strictObject({
  kind: z.enum(runtimeKinds),
  name: runtimeName,
  scope: z
    .string()
    .max(350)
    .regex(/^[a-z0-9][a-z0-9._:/-]*(?: \/[a-zA-Z0-9._/-]*)?$/),
  package: z.string().regex(packagePattern),
  profile: sha256,
})
export const traffic = z
  .array(z.strictObject({ pool: runtimeName, weight: z.int().min(1).max(100) }))
  .min(1)
  .max(8)
  .refine(
    (rows) =>
      rows.reduce((n, row) => n + row.weight, 0) === 100 &&
      new Set(rows.map((row) => row.pool)).size === rows.length,
    'Expected distinct pool names totalling 100 percent',
  )
export const runtimeVersion = z.strictObject({ digest: sha256, traffic: traffic.optional() })
export const runtimeChange = z.strictObject({ current: runtimeVersion, candidate: runtimeVersion })
export const runtimeReading = z
  .strictObject({
    target: runtimeBinding,
    current: runtimeVersion,
    healthy: z.boolean(),
    candidate: runtimeVersion.optional(),
  })
  .refine(({ target, current, candidate }) => {
    const gateway = target.kind === 'nginx' || target.kind === 'traefik'
    return (
      gateway === !!current.traffic &&
      (!candidate || (gateway === !!candidate.traffic && current.digest !== candidate.digest))
    )
  })
export type RuntimeVersion = z.infer<typeof runtimeVersion>
export type RuntimeChange = z.infer<typeof runtimeChange>
export type RuntimeReading = z.infer<typeof runtimeReading>
