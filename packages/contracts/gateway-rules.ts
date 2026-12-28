import { z } from 'zod'
import { pathPolicy, type GateProfile, type PathPolicy } from './host.ts'
import { dnsName } from './images.ts'
import { receiverConfig } from './receiver.ts'
import {
  routeFile,
  runtimeBinding,
  routePrefix,
  sha256,
  traffic,
  maxPaths,
  isGateway,
  type RouteFile,
  type RuntimeTarget,
  type TrafficPath,
} from './runtime.ts'

export { maxPaths, type TrafficPath }
export type RouteDraft = { prefix: string; stripPrefix?: boolean; weights: (string | null)[] }
export function scopeFor(rows: Pick<PathPolicy, 'prefix'>[]) {
  let boundary = rows[0]?.prefix ?? '/'
  while (!rows.every((r) => r.prefix.startsWith(boundary)) && boundary !== '/') {
    boundary = boundary.slice(0, boundary.lastIndexOf('/', boundary.length - 2) + 1)
  }
  return boundary
}
export function allowedPaths(profile: GateProfile): PathPolicy[] {
  return (
    profile.paths ?? [
      {
        prefix: profile.prefix,
        ...(profile.stripPrefix ? { stripPrefix: true as const } : {}),
        pools: profile.pools.map((p) => p.pool),
      },
    ]
  )
}

// Preserve policy order in the public version even if the artifact was written in another order.
export function checkTraffic(allowed: PathPolicy[], value: unknown): TrafficPath[] {
  const file = routeFile.parse(value)
  const rows = file.routes ?? [{ prefix: allowed[0]?.prefix, traffic: file.traffic! }]
  if (rows.length !== allowed.length) throw Error('Missing or additional traffic paths')
  return allowed.map(({ prefix, pools }) => {
    const row = rows.find((r) => r.prefix === prefix)
    if (!row || !row.traffic.every((p) => pools.includes(p.pool)))
      throw Error('Undeclared path or pool')
    return { prefix, traffic: row.traffic }
  })
}
export function toRouteFile(rows: TrafficPath[]): RouteFile {
  return rows.length === 1
    ? { traffic: rows[0]!.traffic }
    : { routes: rows.map(({ prefix, traffic }) => ({ prefix, traffic })) }
}

const publicPath = pathPolicy
  .safeExtend({ traffic })
  .refine((r) => r.traffic.every((p) => r.pools.includes(p.pool)))
const trafficTemplate = z
  .strictObject({
    format: z.literal('io.vibeone.traffic.v1'),
    project: receiverConfig.shape.project,
    environment: receiverConfig.shape.environment,
    target: runtimeBinding,
    digest: sha256.optional(),
    paths: z.array(publicPath).min(1).max(maxPaths),
  })
  .refine(({ target, paths }) => {
    const [host, boundary] = target.scope.split(' ')
    if (
      !isGateway(target.kind) ||
      !host ||
      !host.includes('.') ||
      !dnsName(host) ||
      !boundary ||
      !routePrefix.safeParse(boundary).success
    )
      return false
    if (paths.length === 1 && paths[0]!.prefix !== boundary) return false
    if (
      new Set(paths.map((row) => row.prefix)).size !== paths.length ||
      new Set(paths.flatMap((row) => row.pools)).size > 32
    )
      return false
    return paths.every((row) => row.prefix.startsWith(boundary))
  })
export type TrafficTemplate = z.infer<typeof trafficTemplate>

export function buildTemplate(
  identity: { project: string; environment: string; runtime: RuntimeTarget },
  profile: GateProfile,
  file: RouteFile,
  digest?: string,
): TrafficTemplate {
  const allowed = allowedPaths(profile)
  const rows = checkTraffic(allowed, file)
  return trafficTemplate.parse({
    format: 'io.vibeone.traffic.v1',
    project: identity.project,
    environment: identity.environment,
    target: identity.runtime,
    ...(digest ? { digest } : {}),
    paths: allowed.map((r, i) => ({ ...r, traffic: rows[i]!.traffic })),
  })
}
export function unwrapTemplate(value: unknown, project?: string) {
  const result = trafficTemplate.safeParse(value)
  if (!result.success || (project !== undefined && result.data.project !== project))
    throw Error('Invalid traffic template or project')
  return result.data
}

export function routeDraft(editor: TrafficTemplate) {
  const aliases = Array.from(new Set(editor.paths.flatMap((path) => path.pools)))
  return {
    aliases,
    paths: editor.paths.map((path) => ({
      prefix: path.prefix,
      ...(path.stripPrefix ? { stripPrefix: true } : {}),
      weights: aliases.map((pool) =>
        path.pools.includes(pool)
          ? String(path.traffic.find((t) => t.pool === pool)?.weight ?? 0)
          : null,
      ),
    })),
  }
}
export function collectPaths(paths: RouteDraft[], aliases: string[]) {
  if (new Set(paths.map((r) => r.prefix)).size !== paths.length)
    throw Error('每条路径的前缀须唯一。')
  if (!paths.length || paths.length > maxPaths) throw Error('请配置 1 至 8 条路径。')
  return paths.map(({ prefix, stripPrefix, weights }, i) => {
    if (stripPrefix !== undefined && typeof stripPrefix !== 'boolean')
      throw Error('请核对转发方式。')
    if (stripPrefix && prefix === '/') throw Error('根路径不能移除前缀，请取消勾选或填写其他路径。')
    if (!routePrefix.safeParse(prefix).success)
      throw Error(
        '路径 ' +
          (i + 1) +
          ' 请以斜线开头和结尾，每段仅含字母、数字、下划线或连字符，最长 90 个字符。',
      )
    if (
      weights.length !== aliases.length ||
      weights.some((w) => w !== null && !/^(?:0|[1-9][0-9]?|100)$/.test(w))
    )
      throw Error('请为 ' + prefix + ' 填写 0 至 100 的整数权重。')
    const pools = aliases.filter((_, idx) => weights[idx] !== null)
    const result = traffic.safeParse(
      aliases
        .map((pool, idx) => ({ pool, weight: Number(weights[idx]) }))
        .filter((p) => p.weight > 0),
    )
    if (!result.success)
      throw Error('请将 ' + prefix + ' 的流量权重调整为 100%，最多启用 8 个不同上游。')
    return {
      prefix,
      ...(stripPrefix ? { stripPrefix: true as const } : {}),
      pools,
      traffic: result.data,
    }
  })
}
export function proposedRoutes(editor: TrafficTemplate, paths: RouteDraft[]) {
  const next = collectPaths(paths, routeDraft(editor).aliases)
  if (
    next.some(
      (row, i) =>
        row.stripPrefix !== editor.paths[i]?.stripPrefix || row.prefix !== editor.paths[i]?.prefix,
    )
  )
    throw Error('调整分流不能修改路径或转发方式。')
  const file = toRouteFile(next)
  return { file, rows: checkTraffic(editor.paths, file) }
}

export { sameTraffic } from './gateway-diff.ts'
