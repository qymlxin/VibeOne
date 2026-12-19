import { resolve, join, isAbsolute } from 'node:path'
import { z } from 'zod'
import { packagePattern, dnsName, validRepository } from '../../../packages/contracts/images.ts'
import { runtimeBinding, runtimeName, sha256 } from '../../../packages/contracts/runtime.ts'
import { receiverConfig, read, credentials } from '../settings.ts'
import { hash } from './bundles.ts'

const name = runtimeName.refine(
  (n) => !['all', 'default', 'root', 'self', 'constructor', 'prototype'].includes(n),
  'Use a dedicated workload name',
)
const path = z
  .string()
  .max(500)
  .refine((p) => isAbsolute(p) && resolve(p) === p && p !== '/' && /^[a-zA-Z0-9._/-]+$/.test(p))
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
const gateway = service.extend({
  home: path,
  file: path,
  host: z.string().refine((n) => dnsName(n) && n.includes('.')),
  prefix: z
    .string()
    .max(90)
    .regex(/^\/(?:[a-zA-Z0-9_-]+\/)*$/)
    .default('/'),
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
  .refine((p) => p.kind !== 'nginx' || p.config !== p.file)
  .refine((p) => p.kind !== 'compose' || p.file !== p.override)
export type Profile = z.infer<typeof profileConfig>
export type GateProfile = Extract<Profile, { kind: 'nginx' | 'traefik' }>
export type ProcessProfile = Extract<Profile, { kind: 'pm2' | 'systemd' }>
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
export function resolveHost(input: unknown) {
  const { package: pkg, profile, ...service } = hostConfig.parse(input)
  const { kind, name } = profile
  const scope =
    'repository' in profile
      ? (kind === 'compose' ? profile.project + '/' : '') + profile.repository
      : 'host' in profile
        ? profile.host + ' ' + profile.prefix
        : kind === 'systemd'
          ? name + '.service'
          : name
  const fingerprint = hash(
    JSON.stringify({
      version: 1,
      project: service.project,
      environment: service.environment,
      package: pkg,
      profile,
    }),
  )
  const runtime = runtimeBinding.parse({ kind, name, scope, package: pkg, profile: fingerprint })
  return { profile, spec: { ...service, runtime } }
}
export type HostDestination = ReturnType<typeof resolveHost>['spec']
export function hostSettings(dir: string) {
  const root = resolve(dir)
  const host = resolveHost(JSON.parse(read(join(root, 'config.json'), 32768)))
  const secrets = credentials(root, 'RUNTIME_READ')
  secrets()
  return { ...host, secrets, root }
}
