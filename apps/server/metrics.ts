import { manualState } from '../../packages/contracts/topology.ts'
import { monitorView } from './monitor.ts'
import { engines, stages } from '../../packages/contracts/model.ts'
import type { Project } from './config.ts'
import type { Runs } from './runs.ts'
import type { Store } from './store.ts'
import { resourceRevision } from './probes.ts'
import { incidentSeverities, responseMetrics } from './response-metrics.ts'

const incidentGauges = [
  ['unresolved_incidents', 'Open or acknowledged incidents by severity.', 'unresolved'],
  ['unacknowledged_incidents', 'Open incidents awaiting the first acknowledgment.', 'waiting'],
  [
    'oldest_unacknowledged_incident_age_seconds',
    'Age of the oldest unacknowledged incident since workspace registration, or zero.',
    'waitingSeconds',
  ],
  [
    'oldest_unresolved_incident_age_seconds',
    'Age of the oldest open or acknowledged incident since workspace registration, or zero.',
    'unresolvedSeconds',
  ],
  [
    'handed_over_incidents',
    'Acknowledged incidents that have changed hands at least once.',
    'handedOver',
  ],
  ['incidents_awaiting_review', 'Resolved incidents without a published review.', 'awaitingReview'],
  ['open_corrective_actions', 'Open corrective actions on reviewed incidents.', 'corrective'],
  [
    'overdue_corrective_actions',
    'Open corrective actions due before the current UTC date.',
    'overdue',
  ],
] as const

// Only fixed enum labels are emitted. Stored customer text never enters the exposition.
export function metrics(store: Store, project: Project, runs: Runs) {
  const p = project.id
  const lines: string[] = []
  function gauge<T extends string>(
    name: string,
    description: string,
    label: string,
    values: readonly T[],
    read: (value: T) => number,
  ) {
    const metric = 'vibeone_' + name
    lines.push('# HELP ' + metric + ' ' + description, '# TYPE ' + metric + ' gauge')
    for (const value of values)
      lines.push(metric + '{' + label + '="' + value + '"} ' + read(value))
  }
  gauge('requirements', 'Requirements by current delivery stage.', 'stage', stages, (s) =>
    store.count(p, 'requirement', s),
  )
  lines.push(
    '# HELP vibeone_withdrawn_requirements Requirements temporarily removed from delivery.',
    '# TYPE vibeone_withdrawn_requirements gauge',
    'vibeone_withdrawn_requirements ' + store.count(p, 'requirement', 'withdrawn'),
  )
  gauge(
    'intake',
    'Incoming items by triage state.',
    'state',
    ['pending', 'linked', 'dismissed'],
    (s) => store.count(p, 'intake', s),
  )
  gauge(
    'runner_available',
    'Runner has reported this engine within its availability window.',
    'engine',
    engines,
    (e) => Number(!!project.runnerKey && runs.available(p).includes(e)),
  )
  gauge(
    'runs',
    'Agent executions by state.',
    'state',
    ['queued', 'running', 'cancelling', 'succeeded', 'failed', 'interrupted', 'cancelled'],
    (s) => store.count(p, 'run', s),
  )
  gauge(
    'plugin_deliveries',
    'Subscription deliveries by state.',
    'state',
    ['queued', 'sending', 'delivered', 'failed'],
    (s) => store.count(p, 'delivery', s),
  )
  const incidents = responseMetrics(store, p)
  for (const [name, description, key] of incidentGauges)
    gauge(
      name,
      description,
      'severity',
      incidentSeverities,
      (s) => incidents.find((r) => r.severity === s)![key],
    )
  const pending = dispatches(store, project)
  gauge(
    'pending_dispatches',
    'Current deployments or rollbacks without a final receipt.',
    'state',
    ['pending', 'sending', 'waiting', 'uncertain'],
    (s) => Number(pending.find((row) => row.phase === s)?.n ?? 0),
  )
  const health = healthChecks(store, project)
  gauge(
    'resources',
    'Resources by latest observation. Samples expire after ten minutes.',
    'state',
    ['healthy', 'unhealthy', 'unknown', 'unchecked', 'stale'],
    (s) => health.filter((v) => v === s).length,
  )
  const states = scheduleStatuses(store, project)
  gauge(
    'resource_monitors',
    'Configured periodic checks by last reading or scheduling state.',
    'state',
    ['healthy', 'unhealthy', 'unknown', 'waiting', 'paused', 'late'],
    (s) => states.filter((x) => x === s).length,
  )
  return lines.join('\n') + '\n'
}

export function openIncidents(store: Store, project: Project) {
  const p = project.id
  const incidents = store.db
    .prepare(
      `SELECT json_extract(body,'$.severity') AS severity, COUNT(*) n FROM records WHERE project=? AND kind='incident' AND status IN ('open','acknowledged') GROUP BY severity`,
    )
    .all(p)
  return incidents
}
export function dispatches(store: Store, project: Project) {
  const p = project.id
  const pending = store.db
    .prepare(
      `SELECT json_extract(body,'$.releases[#-1].attempts[#-1].state') AS phase,COUNT(*) n FROM records WHERE project=? AND kind='requirement' AND status IN ('release','observation') GROUP BY phase`,
    )
    .all(p)
  return pending
}
export function healthChecks(store: Store, project: Project) {
  const p = project.id
  const now = Date.parse(store.now())
  const health = project.resources.map((resource) => {
    const last = store.list(p, 'probe', { resource: resource.id, limit: 1 })[0]
    if (!last || last.resourceRevision !== resourceRevision(resource)) return 'unchecked'
    return manualState(last, now)
  })
  return health
}
export function scheduleStatuses(store: Store, project: Project) {
  const states = (project.monitors ?? []).map((rule) => {
    const row = monitorView(store, project, rule.id)
    if (!row) return 'waiting'
    if (row.hold || row.until) return 'paused'
    if (row.late) return 'late'
    return row.streak ? (row.samples.at(-1)?.status ?? 'waiting') : 'waiting'
  })
  return states
}
