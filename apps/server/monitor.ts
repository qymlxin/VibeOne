import type { MonitorCommand } from '../../packages/contracts/commands.ts'
import type {
  MonitorRule,
  MonitorState,
  MonitorViewData,
} from '../../packages/contracts/monitor.ts'
import type { Incident } from '../../packages/contracts/model.ts'
import { authorize, digest, type Config, type Project, type ResourceConfig } from './config.ts'
import type { Probes } from './probes.ts'
import type { Store } from './store.ts'
import type { Context } from './context.ts'
import { observing } from './environments.ts'
import { requireThat } from './errors.ts'

const robot = { id: 'system-monitor', name: '定时巡检' }
type Reading = NonNullable<Awaited<ReturnType<Probes['scheduled']>>>
type Job = { project: string; rule: MonitorRule; resource: ResourceConfig }
function lookup(project: Project, id: string): Job | undefined {
  const rule = project.monitors?.find((r) => r.id === id)
  const resource = project.resources.find((r) => r.id === id)
  if (rule && resource) return { project: project.id, rule, resource }
}
function state(
  store: Store,
  { project, rule, resource }: Job,
  persist: false | 'outer' | 'own' = false,
): MonitorState {
  const fingerprint = digest(JSON.stringify([rule, resource]))
  const row = store.find(project, 'monitor', rule.id)
  if (row?.fingerprint === fingerprint) return row
  const now = store.now()
  const fresh = {
    fingerprint,
    control: (row?.control ?? 0) + 1,
    samples: [],
    streak: 0,
    due: now,
    ...(row?.hold
      ? { hold: true }
      : row?.until
        ? { actor: row.actor, reason: row.reason, until: row.until }
        : {}),
  }
  if (!persist) return { ...fresh, id: rule.id, version: 0, createdAt: now, updatedAt: now }
  const write = () =>
    row
      ? store.save(project, 'monitor', {
          ...fresh,
          id: row.id,
          version: row.version,
          createdAt: row.createdAt,
          updatedAt: now,
        })
      : store.insert(project, 'monitor', fresh, rule.id)
  return persist === 'outer' ? write() : store.atomic(write)
}
export function monitorView(
  store: Store,
  project: Project,
  id: string,
): MonitorViewData | undefined {
  const job = lookup(project, id)
  if (!job) return
  const {
    id: _id,
    version: _version,
    updatedAt: _updated,
    createdAt: _created,
    ...row
  } = state(store, job)
  const late =
    !row.hold &&
    !row.until &&
    Date.parse(store.now()) > Date.parse(row.due) + job.rule.interval * 1000
  return { ...job.rule, ...row, late }
}
export function managedIncident(store: Store, project: Project, item: Incident) {
  return (
    item.origin === 'monitor' &&
    item.resource &&
    monitorView(store, project, item.resource)?.incident === item.id
  )
}
export function controlMonitor(ctx: Context, command: MonitorCommand) {
  const { store, project, member } = ctx
  authorize(member, 'operator')
  const job = lookup(project, command.id)
  requireThat(job, '此巡检已停用，请刷新。', 409)
  const row = state(store, job, 'outer')
  requireThat(
    row.fingerprint === command.fingerprint && row.control === command.version,
    '巡检规则或维护状态已变化，请刷新后核对。',
    409,
  )
  const pause = command.type === 'monitor.pause'
  requireThat(pause !== !!(row.until || row.hold), '维护状态已变化，请刷新。', 409)
  const now = store.now()
  const until = pause
    ? new Date(Date.parse(now) + command.minutes * 60_000).toISOString()
    : undefined
  const updated = store.save(project.id, 'monitor', {
    ...row,
    control: row.control + 1,
    hold: undefined,
    until,
    actor: pause ? member.name : undefined,
    reason: pause ? command.reason : undefined,
    due: until ?? now,
    streak: 0,
  })
  store.event(project.id, member, {
    type: pause ? 'probe.paused' : 'probe.resumed',
    subject: row.id,
    note: pause ? command.minutes + ' 分钟 · ' + command.reason : '恢复定时巡检',
  })
  return { id: row.id, version: updated.control }
}

function record(store: Store, job: Job, before: MonitorState, sample: Reading) {
  const { project: p, rule, resource } = job
  store.atomic(() => {
    const current = store.get(p, 'monitor', rule.id)
    // A pause, manual resume or changed policy invalidates readings that began earlier.
    if (
      current.version !== before.version ||
      current.fingerprint !== before.fingerprint ||
      current.hold ||
      current.until
    )
      return
    const at = store.now()
    const last = current.samples.at(-1)
    const healthy = sample.status === 'healthy'
    const same =
      last &&
      (last.status === 'healthy') === healthy &&
      Date.parse(at) - Date.parse(last.at) <= rule.interval * 2000
    const streak = same ? Math.min(10, current.streak + 1) : 1
    const next: MonitorState = {
      ...current,
      streak,
      summary: sample.summary.slice(0, 300),
      due: new Date(Date.parse(at) + rule.interval * 1000).toISOString(),
      samples: [
        ...current.samples.slice(-23),
        { status: sample.status, at, latencyMs: sample.latencyMs },
      ],
    }
    if (!healthy && !current.incident && streak >= rule.failures) {
      const requirement = observing(store, p, resource.environment, resource.id)?.link.requirement
      const title = resource.name + ' · 定时巡检连续未通过'
      const issue = store.insert(p, 'incident', {
        origin: 'monitor',
        title,
        requirement,
        environment: resource.environment,
        resource: resource.id,
        status: 'open',
        severity: rule.severity,
        detail: '连续 ' + streak + ' 次未通过 · ' + next.summary,
      })
      next.incident = issue.id
      store.event(p, robot, {
        type: 'incident.firing',
        subject: issue.id,
        requirement,
        note: title,
      })
    } else if (healthy && current.incident && streak >= rule.recoveries) {
      const issue = store.get(p, 'incident', current.incident)
      requireThat(
        issue.origin === 'monitor' && issue.resource === resource.id,
        '巡检事件不匹配。',
        409,
      )
      if (issue.status !== 'resolved') {
        const resolution = '定时巡检连续 ' + streak + ' 次健康'
        store.save(p, 'incident', {
          ...issue,
          status: 'resolved',
          resolvedAt: at,
          resolvedBy: robot,
          resolution,
        })
        store.event(p, robot, {
          type: 'incident.resolved',
          subject: issue.id,
          requirement: issue.requirement,
          note: issue.title + ' · ' + resolution,
        })
      }
      delete next.incident
    }
    store.save(p, 'monitor', next)
  })
}

export class Monitors {
  private live = new Map<string, Promise<void>>()
  private cursor = 0
  private jobs: Job[]
  private store: Store
  private config: Config
  private probes: Pick<Probes, 'scheduled'>
  constructor(store: Store, config: Config, probes: Pick<Probes, 'scheduled'>) {
    this.store = store
    this.config = config
    this.probes = probes
    this.jobs = config.projects.flatMap((p) =>
      (p.monitors ?? []).map((rule) => lookup(p, rule.id)!),
    )
  }
  tick() {
    const { store, jobs } = this
    for (let n = 0; n < jobs.length && this.live.size < 12; n++) {
      const job = jobs[this.cursor++ % jobs.length]!
      const key = job.project + '/' + job.rule.id
      if (this.live.has(key)) continue
      let row = state(store, job, 'own')
      if (row.hold || row.due > store.now()) continue
      if (row.until) {
        row = store.atomic(() => {
          const resumed = store.save(job.project, 'monitor', {
            ...row,
            control: row.control + 1,
            until: undefined,
            reason: undefined,
            actor: undefined,
            due: store.now(),
            streak: 0,
          })
          store.event(job.project, robot, {
            type: 'probe.resumed',
            subject: row.id,
            note: '维护期已结束',
          })
          return resumed
        })
      }
      const reading = this.probes
        .scheduled(this.config, job.project, job.resource)
        .then((value) => {
          if (value) record(store, job, row, value)
        })
        .catch(() => {
          console.error('Scheduled resource check failed')
        })
        .finally(() => {
          this.live.delete(key)
        })
      this.live.set(key, reading)
    }
  }
  async drain() {
    await Promise.allSettled(this.live.values())
  }
}
