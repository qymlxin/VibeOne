import { z } from 'zod'
import type { IncidentCommand } from '../../packages/contracts/commands.ts'
import { actionText } from '../../packages/contracts/incident-review.ts'
import type { Incident } from '../../packages/contracts/model.ts'
import { actor, type Context, requireNotWithdrawn } from './context.ts'
import { authorize, digest, type Project } from './config.ts'
import { requireThat } from './errors.ts'
import { managedIncident } from './monitor.ts'
import { receive } from './intake.ts'
import { incidentRecord } from './incident-review.ts'
import type { Store } from './store.ts'

export function incidentCommand({ store, project, member }: Context, c: IncidentCommand) {
  if (
    c.type === 'incident.action' ||
    c.type === 'incident.review' ||
    c.type === 'incident.log' ||
    c.type === 'incident.handover'
  )
    return incidentRecord({ store, project, member }, c)
  const p = project.id
  let item: Incident
  if (c.type === 'incident.report') {
    authorize(member, 'operator', 'reviewer', 'product', 'developer')
    const resource = project.resources.find((r) => r.id === c.resource)
    requireThat(!c.resource || resource, '未配置关联资源')
    if (c.requirement) requireNotWithdrawn(store.get(p, 'requirement', c.requirement))
    item = store.insert(p, 'incident', {
      title: c.title,
      severity: c.severity,
      detail: c.detail,
      status: 'open',
      origin: 'manual',
      resource: c.resource,
      requirement: c.requirement,
      environment: resource?.environment,
    })
  } else {
    authorize(member, 'operator')
    item = store.get(p, 'incident', c.id, c.version)
    switch (c.type) {
      case 'incident.acknowledge':
        requireThat(item.status === 'open', '仅能认领待处理的事件', 409)
        item.status = 'acknowledged'
        item.acknowledgedBy = actor(member)
        item.acknowledgedAt = store.now()
        break
      case 'incident.resolve':
        requireThat(item.status !== 'resolved', '事件已经解决', 409)
        requireThat(item.origin !== 'alertmanager', '上游告警需要 Alertmanager 确认恢复', 409)
        requireThat(!managedIncident(store, project, item), '请等待定时巡检确认持续恢复。', 409)
        item.status = 'resolved'
        item.resolvedBy = actor(member)
        item.resolution = c.resolution
        item.resolvedAt = store.now()
        break
      case 'incident.link':
        requireThat(!item.requirement, '事件已经关联需求', 409)
        item.requirement = requireNotWithdrawn(store.get(p, 'requirement', c.requirement)).id
        break
      case 'incident.followUp': {
        requireThat(!item.intake, '已生成跟进收件', 409)
        const corrective = c.content === 'actions'
        let text = [item.title, item.detail, item.resolution].filter(Boolean).join('\n')
        if (corrective) {
          const book = store.find(p, 'incidentBook', item.id)
          requireThat(
            item.status === 'resolved' && book && book.actions.some((a) => a.status === 'open'),
            '当前没有待整改事项',
            409,
          )
          text = actionText(book.actions)
        }
        const receipt = receive(
          store,
          p,
          {
            source: 'incident',
            externalId: item.id,
            origin: item.requirement ?? (corrective ? '运维整改' : (item.resource ?? '运维反馈')),
            author: corrective ? '运维复盘' : member.name,
            text,
          },
          member,
        )
        requireThat(!receipt.duplicate, '该事件已有跟进收件，请核对收件箱', 409)
        item.intake = receipt.id
        break
      }
    }
    if (item.status === 'resolved') item.resolvedAt ??= item.updatedAt
    item = store.save(p, 'incident', item)
  }
  store.event(p, member, {
    type: c.type,
    subject: item.id,
    requirement: item.requirement,
    note: item.title + (c.type === 'incident.resolve' ? ' · ' + c.resolution : ''),
  })
  return { id: item.id, requirement: item.requirement, version: item.version }
}

const field = z.string().trim().min(1).max(256)
const alert = z.object({
  fingerprint: field,
  status: z.enum(['firing', 'resolved']),
  startsAt: z.iso.datetime({ offset: true }),
  labels: z.record(z.string(), z.string().max(1000)),
  annotations: z.record(z.string(), z.string().max(10000)).default({}),
})
export const alertPayload = z.object({
  version: z.literal('4').optional(),
  alerts: z.array(alert).min(1).max(100),
})
const sender = { id: 'alertmanager', name: 'Alertmanager' }
export function acceptAlerts(store: Store, project: Project, body: unknown) {
  const { alerts } = alertPayload.parse(body)
  const p = project.id
  return store.atomic(() =>
    alerts.map((input) => {
      // One incident per alert occurrence. A late "firing" never revives an already resolved occurrence.
      const id = digest(JSON.stringify([p, input.fingerprint, Date.parse(input.startsAt)]))
      const previous = store.find(p, 'incident', id)
      const resolved = input.status === 'resolved'
      if (previous && (!resolved || previous.status === 'resolved')) return { id, duplicate: true }
      const { labels, annotations } = input
      const resource = project.resources.find((r) => r.id === labels.vibeone_resource)
      const environment =
        resource?.environment ??
        project.environments.find((r) => r.id === labels.vibeone_environment)?.id
      const candidate = labels.vibeone_requirement
        ? store.find(p, 'requirement', labels.vibeone_requirement)
        : undefined
      const requirement = candidate?.status === 'withdrawn' ? undefined : candidate?.id
      const title = (annotations.summary || labels.alertname || input.fingerprint).slice(0, 180)
      const detail = (annotations.description || annotations.message || title).slice(0, 2400)
      const severity =
        labels.severity === 'critical'
          ? 'critical'
          : labels.severity === 'info'
            ? 'info'
            : 'warning'
      const resolution = resolved ? 'Alertmanager 报告恢复' : undefined
      const saved = previous
        ? store.save(p, 'incident', {
            ...previous,
            status: 'resolved',
            resolution,
            resolvedBy: sender,
            resolvedAt: store.now(),
          })
        : store.insert(
            p,
            'incident',
            {
              title,
              detail,
              severity,
              status: resolved ? 'resolved' : 'open',
              origin: 'alertmanager',
              requirement,
              environment,
              resource: resource?.id,
              resolution,
              resolvedBy: resolved ? sender : undefined,
              resolvedAt: resolved ? store.now() : undefined,
            },
            id,
          )
      store.event(p, sender, {
        type: 'incident.' + input.status,
        subject: id,
        requirement: saved.requirement,
        note: saved.title,
      })
      return { id, duplicate: false }
    }),
  )
}
