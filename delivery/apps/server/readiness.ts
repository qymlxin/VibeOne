import { wecomPolicy } from './wecom-message.ts'
import { allowed, buildPasses, engines, chatChannels } from '../../packages/contracts/model.ts'
import {
  readinessReport,
  type CheckId,
  type CheckResult,
  type CheckState,
} from '../../packages/contracts/readiness.ts'
import { authorize, businessIssue, type Project, type Config } from './config.ts'
import type { Context } from './context.ts'
import type { ChatConnections } from './chat.ts'
import type { Runs } from './runs.ts'
import { draftTarget } from './bot.ts'
import { allowedEngine } from './capacity.ts'
import { dispatches, healthChecks, openIncidents, scheduleStatuses } from './metrics.ts'
type Signals = {
  config: Config
  origin: string
  demo: boolean
  runs: Pick<Runs, 'available'>
  chat: Pick<ChatConnections, 'status'>
}

function targets(p: Project, origin: string, issuer?: string) {
  const host = (url: string) => new URL(url).hostname
  return [
    host(origin),
    ...p.resources.map((r) => ('host' in r ? r.host : host(r.url))),
    ...p.environments.flatMap((e) => (e.delivery === 'webhook' ? [host(e.url)] : [])),
    ...p.subscriptions.map((s) => host(s.url)),
    ...[
      issuer,
      p.bot?.provider === 'enterprise' ? p.bot.url : undefined,
      p.gitlab?.projectUrl,
      p.quality?.merge?.projectUrl,
      p.jira?.site,
    ].flatMap((url) => (url ? [host(url)] : [])),
  ]
}
const optional = (enabled: boolean, pass: boolean): CheckState =>
  !enabled ? 'unused' : pass ? 'verified' : 'pending'
export function readiness(
  { member, project: p, store }: Context,
  { config, origin, demo, runs, chat }: Signals,
) {
  authorize(member, 'admin')
  const project = p.id,
    captured = store.now()
  const since = new Date(Date.parse(captured) - 7 * 86400000).toISOString()
  const checks: CheckResult[] = []
  const add = (id: CheckId, status: CheckState, count: number, total = 1) =>
    checks.push({ id, status, count, total })
  const production = p.environments.filter((e) => e.production).length
  const https = origin.startsWith('https:')
  add('https', https ? 'verified' : production && !demo ? 'blocked' : 'pending', Number(https))
  const roles = ['product', 'developer', 'reviewer', 'operator'] as const
  const assigned = roles.filter((role) => p.members.some((m) => m.roles.includes(role))).length
  add('people', assigned === roles.length ? 'verified' : 'pending', assigned, roles.length)
  const independent = p.members.filter(
    (reviewer) =>
      allowed(reviewer, 'reviewer') &&
      (['developer', 'operator', 'product'] as const).every((role) =>
        p.members.some((person) => person.id !== reviewer.id && allowed(person, role)),
      ),
  ).length
  const operators = p.members.filter((m) => allowed(m, 'operator'))
  const canApprove = p.members.some(
    (m) => allowed(m, 'reviewer') && operators.some((op) => op.id !== m.id),
  )
  const conflict = (p.separateReviews && !independent) || (production > 0 && !canApprove)
  add(
    'separation',
    conflict ? 'blocked' : p.separateReviews ? 'verified' : 'pending',
    independent,
    p.members.length,
  )
  const accounts = new Set(config.users.filter((u) => u.subject).map((u) => u.id))
  const mapped = p.members.filter((m) => accounts.has(m.id)).length
  add('identity', optional(!!config.oidc, mapped > 0), mapped, p.members.length)
  const addresses = targets(p, origin, config.oidc?.issuer)
  const reserved = addresses.filter((host) =>
    /(?:^|\.)(?:example(?:\.com|\.net|\.org)?|invalid)\.?$/i.test(host),
  ).length
  add('examples', reserved ? 'blocked' : 'verified', reserved, addresses.length)

  const configured = (['github', 'gitlab', 'jira', 'cloudevents', ...chatChannels] as const).filter(
    (id) => (id === 'cloudevents' ? p.intakeKey : p[id]),
  )
  const links = chatChannels.filter((name) => p[name]).map((name) => chat.status(project, name))
  const found = new Set(
    store.db
      .prepare(
        `SELECT DISTINCT json_extract(body,'$.source') AS source FROM records
          WHERE project=? AND kind='intake' AND updated>=?
            AND json_extract(body,'$.createdAt') BETWEEN ? AND ?
            AND (json_extract(body,'$.source')<>'wecom' OR json_extract(body,'$.wecom.policy')=?)`,
      )
      .all(project, since, since, captured, wecomPolicy(p) ?? null)
      .map((row) => row.source),
  )
  const recent = configured.filter((s) => found.has(s)).length
  add(
    'sources',
    optional(!!configured.length, recent === configured.length),
    recent,
    configured.length,
  )
  const connected = links.filter((s) => s === 'connected').length
  add(
    'chat',
    links.some((s) => s === 'failed' || s === 'disconnected')
      ? 'blocked'
      : optional(!!links.length, connected === links.length),
    connected,
    links.length,
  )
  const drafts =
    p.bot?.provider === 'enterprise'
      ? Number(
          store.db
            .prepare(
              "SELECT COUNT(*) AS n FROM audit a JOIN records r ON r.project=a.project AND r.kind='intakeDraft' AND r.id=a.subject WHERE a.project=? AND a.type='intake.draftReady' AND a.at BETWEEN ? AND ? AND json_extract(r.body,'$.target')=?",
            )
            .get(project, since, captured, draftTarget(p)!.revision)!.n,
        )
      : p.bot
        ? Number(
            store.db
              .prepare(
                "SELECT COUNT(*) AS n FROM audit WHERE project=? AND type='intake.draftReady' AND at BETWEEN ? AND ? AND note LIKE ?",
              )
              .get(project, since, captured, p.bot.provider + ' · %')!.n,
          )
        : 0
  add('drafts', optional(!!p.bot, drafts > 0), drafts, drafts)
  const enabled = p.runnerKey ? engines.filter((e) => allowedEngine(p, e)) : []
  const live = runs.available(project)
  const active = enabled.filter((e) => live.includes(e)).length
  add(
    'runners',
    p.quality?.requireRunnerTree && !active
      ? 'blocked'
      : optional(!!enabled.length, active === enabled.length),
    active,
    enabled.length,
  )
  const outcomes = store.db
    .prepare(
      "SELECT status,COUNT(*) n FROM records WHERE project=? AND kind='run' AND status IN ('succeeded','failed','interrupted','cancelled') AND updated BETWEEN ? AND ? GROUP BY status",
    )
    .all(project, since, captured)
  const done = Number(outcomes.find((r) => r.status === 'succeeded')?.n ?? 0)
  const total = outcomes.reduce((n, row) => n + Number(row.n), 0)
  add('completed', optional(!!p.runnerKey, done > 0), done, total)

  add('prototype', optional(p.requirePrototype, true), Number(p.requirePrototype))
  const builds = p.quality
    ? store
        .list(project, 'build', { limit: 12 })
        .filter((b) => b.createdAt >= since && b.createdAt <= captured)
    : []
  const passing = builds.filter((b) => buildPasses(p.quality, b)).length
  add('builds', optional(!!p.quality, passing > 0), passing, builds.length)
  const missingBusiness = p.environments.filter((e) => e.production && businessIssue(p, e)).length
  if (missingBusiness) add('production', 'blocked', missingBusiness, production)
  else add('production', optional(production > 0, !!p.quality), production, p.environments.length)
  const activeDispatches = dispatches(store, p).filter((row) =>
    ['pending', 'sending', 'waiting', 'uncertain'].includes(String(row.phase)),
  )
  const uncertain = Number(activeDispatches.find((row) => row.phase === 'uncertain')?.n ?? 0)
  const outstanding = activeDispatches.reduce((n, row) => n + Number(row.n), 0)
  add(
    'deployment',
    uncertain ? 'blocked' : optional(!!p.environments.length, !outstanding),
    uncertain,
    outstanding,
  )
  const required = new Set(p.environments.flatMap((e) => e.checks))
  const readings = healthChecks(store, p).filter((_, index) => required.has(p.resources[index]!.id))
  const healthy = readings.filter((s) => s === 'healthy').length
  add(
    'probes',
    readings.some((s) => s === 'unhealthy' || s === 'unknown')
      ? 'blocked'
      : optional(!!required.size, healthy === required.size),
    healthy,
    required.size,
  )
  const schedules = scheduleStatuses(store, p)
  const current = schedules.filter((v) => v === 'healthy').length
  add(
    'schedules',
    optional(!!schedules.length, current === schedules.length),
    current,
    schedules.length,
  )
  const incidents = openIncidents(store, p)
  const urgent = Number(incidents.find((row) => row.severity === 'critical')?.n ?? 0)
  const unresolved = incidents.reduce((n, row) => n + Number(row.n), 0)
  add('incidents', urgent ? 'blocked' : unresolved ? 'pending' : 'verified', urgent, unresolved)
  const unsent = ['failed', 'queued', 'sending'].reduce(
    (n, status) => n + store.count(project, 'delivery', status),
    0,
  )
  add(
    'extensions',
    unsent ? 'pending' : optional(!!p.subscriptions.length, true),
    unsent,
    p.subscriptions.length,
  )
  return readinessReport.parse({ format: 1, project, captured, demo, checks })
}
