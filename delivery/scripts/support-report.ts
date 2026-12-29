import { createHash } from 'node:crypto'
import { z } from 'zod'

export const reportFormat = 'io.vibeone.support.v1'
export const reportLimit = 32 * 1024
export const referenceLimit = 4096
export const supportedSchema = 6
const count = z.int().nonnegative()
const version = z.string().regex(/^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/)
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const access = z.enum(['private', 'shared', 'unchecked', 'missing', 'unsafe', 'unreadable'])

export const runtimeReport = z.strictObject({
  package: version,
  node: version,
  sqlite: version,
  platform: z.enum(['linux', 'darwin', 'win32', 'other']),
  architecture: z.enum(['x64', 'arm64', 'other']),
})
export const storageReport = z.strictObject({
  instance: access,
  settings: access,
  data: access,
  credentials: access,
  database: access,
  available: z.enum(['below256MiB', 'below1GiB', 'below10GiB', 'atLeast10GiB', 'unknown']),
})

const references = z.union([
  z.strictObject({ state: z.enum(['incomplete', 'limited']) }),
  z
    .strictObject({
      state: z.literal('checked'),
      total: count.max(referenceLimit),
      missing: count,
      unsafe: count,
      shared: count,
      unreadable: count,
    })
    .refine((r) => r.missing + r.unsafe + r.shared + r.unreadable <= r.total),
])

// These are project counts. A project may appear in several groups.
const coverage = z.strictObject({
  intakeApi: count,
  chat: count,
  issues: count,
  drafting: count,
  runner: count,
  builds: count,
  deployment: count,
  production: count,
  monitors: count,
  alerts: count,
  subscriptions: count,
  metrics: count,
  audit: count,
})
const targets = z.strictObject({
  total: count,
  production: count,
  productionWithoutBuilds: count,
  productionWithoutReceipt: count,
  invalidChecks: count,
})

export const settingsReport = z.union([
  z.strictObject({
    state: z.enum(['missing', 'unsafe', 'unreadable', 'invalid', 'limited', 'changed']),
  }),
  z
    .strictObject({
      state: z.enum(['ready', 'inconsistent']),
      projects: count.positive(),
      coverage,
      targets,
      references,
    })
    .refine(
      ({ state, projects, coverage: c, targets: t, references: r }) =>
        Object.values(c).every((n) => n <= projects) &&
        c.production <= c.deployment &&
        c.deployment <= t.total &&
        c.production <= t.production &&
        (c.deployment === 0) === (t.total === 0) &&
        (c.production === 0) === (t.production === 0) &&
        t.production <= t.total &&
        t.productionWithoutBuilds <= t.production &&
        t.productionWithoutReceipt <= t.production &&
        t.invalidChecks <= t.total &&
        (state === 'ready'
          ? r.state !== 'incomplete' && !t.invalidChecks && !t.productionWithoutReceipt
          : r.state === 'incomplete'),
    ),
])

export const workCounts = z
  .strictObject({
    pendingIntake: count,
    queuedRuns: count,
    queuedAtLeast15m: count,
    activeRuns: count,
    runsWithoutLease: count,
    failedRuns: count,
    interruptedRuns: count,
    openIncidents: count,
    criticalOpenIncidents: count,
    pendingDeliveries: count,
    failedDeliveries: count,
    unknownFeedback: count,
    unsettledDeployments: count,
    uncertainDeployments: count,
  })
  .refine(
    (w) =>
      w.queuedAtLeast15m <= w.queuedRuns &&
      w.runsWithoutLease <= w.activeRuns &&
      w.criticalOpenIncidents <= w.openIncidents &&
      w.uncertainDeployments <= w.unsettledDeployments,
  )

export const databaseReport = z.union([
  z.strictObject({
    state: z.enum([
      'missing',
      'empty',
      'unsafe',
      'incomplete',
      'unreadable',
      'busy',
      'limited',
      'changed',
    ]),
  }),
  z.strictObject({
    state: z.literal('unsupported'),
    schema: z
      .int()
      .min(-2147483648)
      .max(2147483647)
      .refine((s) => s !== supportedSchema),
  }),
  z
    .strictObject({
      state: z.literal('ready'),
      schema: z.literal(supportedSchema),
      mode: z.enum(['wal', 'standalone']),
      audit: z.strictObject({
        events: count,
        latest: z.enum(['none', 'within24h', 'within7d', 'older', 'future', 'invalid']),
      }),
      work: workCounts,
      recovery: z.strictObject({
        markers: count,
        interruptedRuns: count,
        pausedMonitors: count,
        heldDeliveries: count,
      }),
    })
    .refine(
      ({ audit: a, work: w, recovery: r }) =>
        (a.events === 0) === (a.latest === 'none') &&
        r.markers <= a.events &&
        r.interruptedRuns <= w.interruptedRuns &&
        r.heldDeliveries <= w.failedDeliveries,
    ),
])
export type SettingsReport = z.infer<typeof settingsReport>
export type DatabaseReport = z.infer<typeof databaseReport>
export const supportReport = z.strictObject({
  capturedAt: z.iso.datetime({ precision: 3 }),
  runtime: runtimeReport,
  storage: storageReport,
  configuration: settingsReport,
  database: databaseReport,
})
export type SupportReport = z.infer<typeof supportReport>
const envelope = z.strictObject({
  format: z.literal(reportFormat),
  report: supportReport,
  contentSha256: digest,
})

function sha256(bytes: Buffer | string) {
  return createHash('sha256').update(bytes).digest('hex')
}

export function encodeReport(value: SupportReport) {
  const report = supportReport.parse(value)
  const contentSha256 = sha256(JSON.stringify(report))
  const bytes = Buffer.from(
    JSON.stringify({ format: reportFormat, report, contentSha256 }, null, 2) + '\n',
  )
  if (bytes.length > reportLimit) throw Error('Report exceeds limit')
  return bytes
}

// Re-encode after strict parsing. Any extra bytes, duplicate keys or checksum changes fail.
export function verifyReport(bytes: Buffer, expected?: string) {
  if (!bytes.length || bytes.length > reportLimit) throw Error('Unexpected report size')
  const fileSha256 = sha256(bytes)
  if (expected !== undefined && expected !== fileSha256) throw Error('Unexpected report digest')
  const { format, report } = envelope.parse(JSON.parse(bytes.toString('utf8')))
  if (!bytes.equals(encodeReport(report))) throw Error('Unexpected report contents')
  return {
    format,
    bytes: bytes.length,
    sha256: fileSha256,
    configuration: report.configuration.state,
    database: report.database.state,
  }
}
