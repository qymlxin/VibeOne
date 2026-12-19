import { z } from 'zod'
import { runtimeKinds, isGateway, type RuntimeTarget } from '../plugin-sdk/src/runtime.ts'
import { validDigest, packagePattern } from './images.ts'
export { runtimeKinds, isGateway, type RuntimeTarget }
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
export const maxPaths = 8
export const runtimeProbeMs = 2_500
export const runtimeReadMs = 15_000
// The receiver finishes before the workspace deadline, including on disjoint 8 × 8 paths.
export const gatewayLimits = {
  concurrency: 16,
  liveMs: 14_000,
  previewMs: 25_000,
  workspacePreviewMs: 27_000,
} as const
export const routePrefix = z
  .string()
  .max(90)
  .regex(/^\/(?:[a-zA-Z0-9_-]+\/)*$/)
export const routeRows = z
  .array(z.strictObject({ prefix: routePrefix, traffic }))
  .min(2)
  .max(maxPaths)
  .refine(
    (rows) => new Set(rows.map((r) => r.prefix)).size === rows.length,
    'Expected distinct route paths',
  )
const distribution = { traffic: traffic.optional(), routes: routeRows.optional() }
export const routeFile = z
  .strictObject(distribution)
  .refine(
    (v) => Boolean(v.traffic) !== Boolean(v.routes),
    'Expected either one traffic list or a complete path table',
  )
// The receiver owns path handling. Weight artifacts cannot include this metadata.
const stripped = z
  .array(routePrefix.refine((s) => s !== '/'))
  .min(1)
  .max(maxPaths)
export const runtimeVersion = z
  .strictObject({ digest: sha256, ...distribution, stripPrefixes: stripped.optional() })
  .refine((v) => {
    if (v.traffic && v.routes) return false
    const selected = v.stripPrefixes
    if (!selected) return true
    if (v.traffic) return selected.length === 1
    if (!v.routes) return false
    const ordered = v.routes.filter((r) => selected.includes(r.prefix))
    return (
      ordered.length === selected.length &&
      selected.every((prefix, i) => ordered[i]!.prefix === prefix)
    )
  })
function samePrefixes(current: RuntimeVersion, candidate: RuntimeVersion) {
  const from = current.stripPrefixes,
    to = candidate.stripPrefixes
  return from?.length === to?.length && (!from || from.every((path, i) => path === to?.[i]))
}
export const runtimeChange = z
  .strictObject({ current: runtimeVersion, candidate: runtimeVersion })
  .refine(({ current, candidate }) => samePrefixes(current, candidate))
export const runtimeReading = z
  .strictObject({
    target: runtimeBinding,
    current: runtimeVersion,
    healthy: z.boolean(),
    candidate: runtimeVersion.optional(),
  })
  .refine(({ target, current, candidate }) => {
    const gateway = isGateway(target.kind)
    if (gateway !== Boolean(current.traffic || current.routes)) return false
    if (
      current.traffic &&
      current.stripPrefixes &&
      current.stripPrefixes[0] !== target.scope.split(' ')[1]
    )
      return false
    if (current.routes) {
      const boundary = target.scope.split(' ')[1]
      if (
        !boundary ||
        !routePrefix.safeParse(boundary).success ||
        current.routes.some((r) => !r.prefix.startsWith(boundary))
      )
        return false
    }
    if (!candidate) return true
    if (
      !samePrefixes(current, candidate) ||
      current.digest === candidate.digest ||
      Boolean(current.traffic) !== Boolean(candidate.traffic) ||
      current.routes?.length !== candidate.routes?.length
    )
      return false
    return (
      !current.routes ||
      current.routes.every((row, i) => row.prefix === candidate.routes?.[i]?.prefix)
    )
  })
export type RouteFile = z.infer<typeof routeFile>
export type TrafficPath = z.infer<typeof routeRows>[number]
export type RuntimeVersion = z.infer<typeof runtimeVersion>
export type RuntimeChange = z.infer<typeof runtimeChange>
export type RuntimeReading = z.infer<typeof runtimeReading>
