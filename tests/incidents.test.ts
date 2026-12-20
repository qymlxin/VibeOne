import test from 'node:test'
import assert from 'node:assert/strict'
import { acceptAlerts, incidentCommand } from '../apps/server/incidents.ts'
import { scenario } from './fixtures.ts'
import type { IncidentCommand } from '../packages/contracts/commands.ts'
import { Problem } from '../apps/server/errors.ts'

test('one incident per alert occurrence, deduplication, recovery and product follow-up', (t) => {
  const { store, id, ctx, project } = scenario(t)
  const message = {
    fingerprint: 'af12',
    status: 'firing',
    startsAt: '2026-02-01T10:10:10.000Z',
    labels: {
      severity: 'critical',
      alertname: 'API errors',
      vibeone_requirement: id,
      vibeone_resource: 'probe',
    },
    annotations: { description: '5xx spike' },
  }
  const deliver = (data = message) =>
    acceptAlerts(store, project, { version: '4', alerts: [data] })[0]!
  const first = deliver()
  assert.ok(!first.duplicate && deliver().duplicate)
  const incident = () => store.get('ONE', 'incident', first.id)
  const act = (c: IncidentCommand) => store.atomic(() => incidentCommand(ctx('operator'), c))
  assert.equal(incident().environment, 'stage')
  assert.equal(incident().requirement, id)
  act({ type: 'incident.acknowledge', id: first.id, version: 1 })
  assert.equal(incident().status, 'acknowledged')
  assert.equal(incident().acknowledgedBy?.id, 'operator')
  assert.ok(incident().acknowledgedAt)
  assert.throws(
    () => act({ type: 'incident.resolve', id: first.id, version: 2, resolution: 'local override' }),
    /Alertmanager/,
  )
  assert.ok(deliver().duplicate)
  assert.equal(incident().status, 'acknowledged')
  deliver({ ...message, status: 'resolved' })
  assert.ok(deliver().duplicate)
  assert.equal(incident().status, 'resolved')
  assert.equal(incident().resolvedBy?.id, 'alertmanager')
  assert.equal(incident().acknowledgedBy?.id, 'operator')
  act({ type: 'incident.followUp', id: first.id, version: 3 })
  assert.equal(store.get('ONE', 'intake', incident().intake!).origin, id)
  assert.throws(() => act({ type: 'incident.followUp', id: first.id, version: 4 }), Problem)
  assert.notEqual(deliver({ ...message, startsAt: '2026-02-02T10:10:10Z' }).id, first.id)
  assert.equal(store.count('ONE', 'incident'), 2)
})
test('incident linkage uses only this project and remediation is restricted', (t) => {
  const { store, ctx, id } = scenario(t)
  const c = {
    type: 'incident.report',
    title: 'Timeout',
    detail: 'logs',
    severity: 'warning',
  } as const
  assert.throws(
    () => store.atomic(() => incidentCommand(ctx(), { ...c, requirement: 'OTHER-1' })),
    Problem,
  )
  const item = store.atomic(() => incidentCommand(ctx('developer'), c))
  const link = { type: 'incident.link', id: item.id, version: 1, requirement: id } as const
  assert.throws(() => store.atomic(() => incidentCommand(ctx('viewer'), link)), Problem)
  store.atomic(() => incidentCommand(ctx('operator'), link))
  store.atomic(() =>
    incidentCommand(ctx('operator'), {
      type: 'incident.resolve',
      id: item.id,
      version: 2,
      resolution: 'updated',
    }),
  )
  assert.equal(store.get('ONE', 'incident', item.id).status, 'resolved')
  assert.equal(store.get('ONE', 'incident', item.id).resolvedBy?.id, 'operator')
})
