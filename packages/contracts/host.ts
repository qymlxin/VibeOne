import { z } from 'zod'
import { packagePattern, dnsName, validRepository } from './images.ts'
import { runtimeBinding, runtimeName, sha256, routePrefix, maxPaths } from './runtime.ts'
import { receiverConfig } from './receiver.ts'

const name = runtimeName.refine(
  (n) => !['all', 'default', 'root', 'self', 'constructor', 'prototype'].includes(n),
  'Use a dedicated workload name',
)
const path = z
  .string()
  .max(500)
  .refine(
    (p) =>
      p.startsWith('/') &&
      p
        .split('/')
        .slice(1)
        .every((segment) => !!segment && segment !== '.' && segment !== '..') &&
      /^[a-zA-Z0-9._/-]+$/.test(p),
  )
const port = z.int().min(1024).max(65535)
const service = z.strictObject({
  name,
  port,
  probe: z
    .string()
    .max(160)
    .regex(/^\/[a-zA-Z0-9_/-]*$/)
    .default('/healthz'),
})
const image = service.extend({ repository: z.string().refine(validRepository) })
const single = image.extend({
  containerPort: z.int().min(1).max(65535),
  user: z
    .string()
    .regex(/^[1-9][0-9]{0,7}:[1-9][0-9]{0,7}$/)
    .default('65532:65532'),
  memoryMB: z.int().min(32).max(262144).default(512),
  cpus: z.number().min(0.1).max(128).default(1),
})
const processTarget = service.extend({ home: path })
const upstream = z.strictObject({
  pool: runtimeName,
  host: z.string().refine(dnsName),
  port: z.int().min(1).max(65535),
})
export const pathPolicy = z
  .strictObject({
    prefix: routePrefix,
    stripPrefix: z.literal(true).optional(),
    pools: z
      .array(runtimeName)
      .min(1)
      .max(32)
      .refine((names) => new Set(names).size === names.length),
  })
  .refine((r) => !r.stripPrefix || r.prefix !== '/', 'The root path cannot be stripped')
export type PathPolicy = z.infer<typeof pathPolicy>
export function matchesRoute(path: string, prefix: string) {
  return path.startsWith(prefix) || path === prefix.slice(0, -1)
}
const gateway = service.extend({
  home: path,
  file: path,
  host: z.string().refine((n) => dnsName(n) && n.includes('.')),
  prefix: routePrefix.default('/'),
  stripPrefix: z.literal(true).optional(),
  paths: z.array(pathPolicy).min(2).max(maxPaths).optional(),
  pools: z
    .array(upstream)
    .min(1)
    .max(32)
    .refine(
      (rows) =>
        new Set(rows.map((r) => r.pool)).size === rows.length &&
        new Set(rows.map((r) => r.host + ':' + r.port)).size === rows.length,
    ),
})
export const profileConfig = z
  .discriminatedUnion('kind', [
    single.extend({ kind: z.literal('docker') }),
    single.extend({ kind: z.literal('podman') }),
    image.extend({
      kind: z.literal('compose'),
      project: runtimeName,
      override: path.refine((p) => /\.ya?ml$/.test(p)),
      file: path,
      checksum: sha256,
    }),
    image.extend({ kind: z.literal('swarm'), serviceId: z.string().regex(/^[a-z0-9]{25}$/) }),
    processTarget.extend({ kind: z.literal('systemd') }),
    processTarget.extend({ kind: z.literal('pm2') }),
    processTarget.extend({
      kind: z.literal('supervisor'),
      home: path.max(80),
      config: path,
      checksum: sha256,
    }),
    gateway.extend({
      kind: z.literal('caddy'),
      home: path.max(80),
      file: path.refine((p) => p.endsWith('.caddyfile') || p.endsWith('/Caddyfile')),
    }),
    gateway.extend({ kind: z.literal('haproxy'), file: path.refine((p) => p.endsWith('.cfg')) }),
    gateway.extend({
      kind: z.literal('nginx'),
      file: path.refine((p) => p.endsWith('.conf')),
      config: path,
      checksum: sha256,
    }),
    gateway.extend({
      kind: z.literal('traefik'),
      file: path.refine((p) => /\.ya?ml$/.test(p)),
      entryPoint: runtimeName,
    }),
  ])
  .refine(
    (p) => {
      if (!('pools' in p)) return true
      if (p.stripPrefix && (p.paths || p.prefix === '/' || p.probe.includes('//'))) return false
      if (!p.paths) return true
      const { paths, prefix, pools, probe } = p
      if (probe.includes('//') || new Set(paths.map((r) => r.prefix)).size !== paths.length)
        return false
      const names = new Set(pools.map((p) => p.pool))
      return paths.every((route) => {
        const check = route.prefix + probe.slice(1)
        return (
          route.prefix.startsWith(prefix) &&
          route.pools.every((pool) => names.has(pool)) &&
          !paths.some(
            (other) =>
              other.prefix.length > route.prefix.length && matchesRoute(check, other.prefix),
          )
        )
      })
    },
    {
      path: ['paths'],
      message:
        'Check the prefix boundary, distinct allowed upstreams and health path for every route',
    },
  )
  .refine((p) => p.kind !== 'nginx' || p.config !== p.file)
  .refine((p) => p.kind !== 'compose' || p.file !== p.override)
export type Profile = z.infer<typeof profileConfig>
export type GateProfile = Extract<Profile, { pools: unknown }>
export type ProcessProfile = Exclude<Extract<Profile, { home: string }>, GateProfile>
export type ImageProfile = Extract<Profile, { repository: string }>
export type SingleProfile = Extract<Profile, { kind: 'docker' | 'podman' }>
export const hostConfig = receiverConfig
  .omit({ image: true, kubernetes: true })
  .extend({
    package: z.string().regex(packagePattern),
    profile: profileConfig,
  })
  .refine(
    (v) => v.port !== v.profile.port,
    'The receiver and managed service must have different ports',
  )
export type HostConfig = z.output<typeof hostConfig>
export function hostIdentity({ package: pkg, profile, ...service }: HostConfig) {
  const { kind, name } = profile
  const scope =
    'repository' in profile
      ? (kind === 'compose' ? profile.project + '/' : '') + profile.repository
      : 'host' in profile
        ? profile.host + ' ' + profile.prefix
        : kind === 'systemd'
          ? name + '.service'
          : name
  const source = JSON.stringify({
    version: 1,
    project: service.project,
    environment: service.environment,
    package: pkg,
    profile,
  })
  function bind(fingerprint: string) {
    const runtime = runtimeBinding.parse({ kind, name, scope, package: pkg, profile: fingerprint })
    return { profile, spec: { ...service, runtime } }
  }
  return { source, bind }
}
