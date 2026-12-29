import { event } from '../../packages/plugin-sdk/src/events.ts'
import type { AuditEvent } from '../../packages/contracts/model.ts'
import { type Config, type Subscription, digest, getProject } from './config.ts'
import type { Store } from './store.ts'
import { deliver } from './http.ts'
import { requireThat } from './errors.ts'

function signature(sub: Subscription) {
  return digest(JSON.stringify(sub))
}
const delays = [10_000, 60_000, 300_000, 1_800_000]
export class Plugins {
  readonly store: Store
  readonly config: Config
  private active = false
  constructor(config: Config, store: Store) {
    this.store = store
    this.config = config
    store.onEvent = (e) => this.enqueue(e)
  }
  private enqueue(e: AuditEvent) {
    const { store, config } = this
    // Lease cleanup still audits retired projects. Never route those events to another tenant.
    const project = config.projects.find((project) => project.id === e.project)
    if (!project) return
    for (const sub of project.subscriptions) {
      if (!sub.events.some((group) => e.type.startsWith(group + '.'))) continue
      // Keep customer text, URLs, names and SDK artifacts out of external deliveries.
      const minimal: AuditEvent = {
        seq: e.seq,
        project: e.project,
        type: e.type,
        subject: e.subject,
        requirement: e.requirement,
        at: e.at,
        note: '',
        actor: {
          id:
            [
              'incident.log',
              'incident.handover',
              'incident.review',
              'incident.action',
              'incident.followUp',
            ].includes(e.type) ||
            (e.type === 'intake.received' && e.note.startsWith('incident · '))
              ? ''
              : e.actor.id,
          name: '',
        },
      }
      store.insert(project.id, 'delivery', {
        event: minimal,
        subscription: sub.id,
        endpointRevision: signature(sub),
        status: 'queued',
        attempts: 0,
        nextAt: e.at,
      })
    }
  }
  retry(project: string, id: string) {
    const row = this.store.get(project, 'delivery', id)
    requireThat(row.status === 'failed', '只有失败的投递可以重试')
    const sub = getProject(this.config, project).subscriptions.find(
      (sub) => sub.id === row.subscription,
    )
    requireThat(sub && signature(sub) === row.endpointRevision, '订阅配置已变化，请核对原始目标')
    this.store.save(project, 'delivery', {
      ...row,
      status: 'queued',
      nextAt: this.store.now(),
      attempts: 0,
    })
  }
  async drain() {
    if (this.active) return
    this.active = true
    const { store, config } = this
    try {
      const due = store.db
        .prepare(
          `SELECT project,id FROM records WHERE kind='delivery' AND status IN ('queued','sending') AND json_extract(body,'$.nextAt')<=? ORDER BY updated ASC LIMIT 12`,
        )
        .all(store.now())
      await Promise.allSettled(
        due.map(async (row) => {
          const p = String(row.project),
            id = String(row.id)
          const project = config.projects.find((proj) => proj.id === p)
          const now = Date.parse(store.now())
          const item = store.atomic(() => {
            const delivery = store.get(p, 'delivery', id)
            if (
              delivery.status === 'delivered' ||
              delivery.status === 'failed' ||
              Date.parse(delivery.nextAt) > now
            )
              return
            return store.save(p, 'delivery', {
              ...delivery,
              status: 'sending',
              attempts: delivery.attempts + 1,
              nextAt: new Date(now + 60_000).toISOString(),
            })
          })
          if (!item) return
          const sub = project?.subscriptions.find((s) => s.id === item.subscription)
          let message = 'configuration_changed',
            delivered = false
          if (sub && signature(sub) === item.endpointRevision) {
            const e = item.event
            const body = event(p, p + '-' + e.seq, e.type, e.subject, e.at, {
              actor: e.actor.id || undefined,
              requirement: e.requirement,
              sequence: e.seq,
            })
            try {
              const status = await deliver(sub.url, config.secret(sub.signingKey), body)
              delivered = status >= 200 && status < 300
              message = 'HTTP ' + status
            } catch {
              message = 'connection_error'
            }
          }
          const retry = delays[item.attempts - 1]
          const status = delivered
            ? 'delivered'
            : !retry || message === 'configuration_changed'
              ? 'failed'
              : 'queued'
          store.atomic(() =>
            store.save(p, 'delivery', {
              ...item,
              message,
              status,
              nextAt: new Date(now + (retry ?? 0)).toISOString(),
            }),
          )
        }),
      )
    } finally {
      this.active = false
    }
  }
}
