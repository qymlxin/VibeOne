import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { Permission } from '../packages/contracts/model.ts'
import { incidentResponse } from '../packages/contracts/incident-response.ts'
import { updateLimit } from '../packages/contracts/incident-review.ts'
import { executeCommand } from '../apps/server/commands.ts'
import { Runs } from '../apps/server/runs.ts'
import { createServer } from '../apps/server/server.ts'
import { Plugins } from '../apps/server/plugins.ts'
import { page, pageQuery } from '../apps/server/views.ts'
import { incidentSnapshot } from '../apps/server/incident-review.ts'
import { acceptAlerts } from '../apps/server/incidents.ts'
import { scenario, loopback, testKey } from './fixtures.ts'
function setup(t: TestContext, patch: Record<string, unknown> = {}) {
  const s = scenario(t, patch, () => new Date('2026-12-01T00:00:00Z').toISOString())
  const { store, ctx } = s
  const runs = new Runs(store)
  const act = (command: object, as: Permission = 'operator', key: string = randomUUID()) =>
    executeCommand(ctx(as), runs, key, command)
  const newCase = () =>
    act({
      type: 'incident.report',
      severity: 'critical',
      title: 'DB throughput',
      detail: 'private symptom',
      requirement: s.id,
    })
  const { id } = newCase()
  const read = () => incidentResponse.parse(incidentSnapshot(ctx('viewer'), id))
  const row = () => store.get('ONE', 'incident', id)
  const ref = () => ({ id, version: row().version })
  const send = (input: object, as: Permission = 'operator', key?: string) =>
    act({ ...ref(), ...input }, as, key)
  const list = (scope: string, as: Permission = 'operator', offset = 0) =>
    page(ctx(as), pageQuery.parse({ kind: 'incident', scope, limit: 1, offset }))
  const resolve = () => send({ type: 'incident.resolve', resolution: 'private recovery' })
  return { ...s, id, req: s.id, act, read, send, list, ref, newCase, row, resolve }
}
const log = { type: 'incident.log', kind: 'mitigation', note: 'private work note' }
const claim = { type: 'incident.acknowledge' }
const handoff = { type: 'incident.handover', to: 'admin', note: 'private shift' }
test('a handoff retains the first responder, the live lead controls mine and only the detailed project route exposes notes', async (t) => {
  const { read, store, ctx, send, list, newCase, id, config, resolve } = setup(t)
  assert.deepEqual(read().updates, [])
  assert.throws(() => send(handoff), /认领/)
  for (const who of ['viewer', 'product', 'developer', 'reviewer'] as const)
    assert.throws(() => send(log, who), { statusCode: 403 })
  send(log)
  send(claim)
  assert.equal(list('mine').total, 1)
  for (const to of ['operator', 'developer', 'viewer', 'missing'])
    assert.throws(() => send({ ...handoff, to }))
  send(handoff)
  assert.equal(list('mine').total, 0)
  assert.equal(list('mine', 'admin').total, 1)
  const { incident: i, updates } = read()
  assert.equal(i.acknowledgedBy?.id, 'operator')
  assert.equal(i.coordinator?.id, 'admin')
  assert.equal(i.logCount, 2)
  assert.deepEqual(
    updates.map((u) => u.kind),
    ['mitigation', 'handover'],
  )
  assert.equal(updates[0]?.note, log.note)
  assert.ok(!JSON.stringify(list('active')).includes(log.note))
  assert.ok(!JSON.stringify(store.history('ONE')).includes(log.note))
  for (let k = 0; k < 4; k++) newCase()
  const top = list('mine', 'admin').items[0]!
  assert.ok('id' in top && top.id === id)
  assert.throws(
    () => incidentSnapshot({ ...ctx(), project: { ...ctx().project, id: 'TWO' } }, id),
    { statusCode: 404 },
  )
  const app = await createServer({ config, store, origin: 'https://example.internal' })
  t.after(() => app.close())
  const get = (key: string, item = id) =>
    app.inject({
      url: '/api/projects/ONE/incidents/' + item + '/review',
      headers: { host: 'example.internal', authorization: 'Bearer ' + testKey(key) },
    })
  assert.equal((await get('RUNNER_KEY')).statusCode, 401)
  assert.equal((await get('USER_VIEWER', 'absent')).statusCode, 404)
  assert.deepEqual(incidentResponse.parse((await get('USER_VIEWER')).json()).updates, updates)
  resolve()
  assert.equal(list('mine', 'admin').total, 0)
  assert.throws(() => send(log), /已解决/)
  assert.throws(() => send(handoff), /已解决/)
})
test('retries require the live role, bad writes roll back and bounded progress cannot prevent recovery', (t) => {
  const { store, send, read, ref, act, member, resolve } = setup(t)
  assert.throws(() => send({ ...log, note: ' ' }))
  assert.throws(() => send({ ...log, kind: 'handover' }))
  assert.throws(() => send({ ...log, extra: 'impersonate' }))
  const key = randomUUID(),
    body = { ...log, ...ref() }
  const first = act(body, 'operator', key)
  assert.deepEqual(act(body, 'operator', key), first)
  assert.throws(() => act({ ...body, note: 'changed' }, 'operator', key), { statusCode: 409 })
  assert.throws(() => act(body), { statusCode: 409 })
  member('operator').roles = ['viewer']
  assert.throws(() => act(body, 'operator', key), { statusCode: 403 })
  member('operator').roles = ['operator']
  const old = read()
  store.onEvent = () => {
    throw Error('cancel event')
  }
  assert.throws(() => send(log), /cancel event/)
  store.onEvent = undefined
  assert.deepEqual(read(), old)
  for (let k = 1; k < updateLimit; k++) send(log)
  assert.throws(() => send(log), /上限/)
  resolve()
  assert.equal(read().updates.length, updateLimit)
})
test('handoff and logs never leak actor, recipient, title or content in signed event payloads', async (t) => {
  const raw: string[] = []
  const url = await loopback(t, async (req, res) => {
    let text = ''
    for await (const chunk of req) text += chunk
    raw.push(text)
    res.writeHead(204).end()
  })
  const { store, send, config } = setup(t, {
    subscriptions: [
      {
        id: 'ext',
        name: 'Receiver',
        events: ['incident'],
        url,
        signingKey: 'SIGN',
      },
    ],
  })
  send(claim)
  const plugins = new Plugins(config, store)
  send(log)
  send(handoff)
  await plugins.drain()
  assert.equal(raw.length, 2)
  for (const body of raw) {
    assert.ok(!/private|operator|admin|DB throughput/.test(body))
    assert.ok(!('actor' in JSON.parse(body).data))
  }
})
test('a delayed Alertmanager recovery preserves response notes and refuses stale handoff', (t) => {
  const { store, project, act, ctx } = setup(t)
  const deliver = (status: string) =>
    acceptAlerts(store, project, {
      alerts: [
        {
          fingerprint: 'abc',
          status,
          startsAt: '2026-11-30T00:00:00Z',
          labels: { alertname: 'test' },
        },
      ],
    })[0]!.id
  const id = deliver('firing')
  act({ ...claim, id, version: 1 })
  act({ ...log, id, version: 2 })
  act({ ...handoff, id, version: 3 })
  assert.equal(deliver('resolved'), id)
  assert.throws(() => act({ ...handoff, to: 'operator', id, version: 4 }), { statusCode: 409 })
  const result = incidentSnapshot(ctx(), id)
  assert.equal(result.incident.status, 'resolved')
  assert.equal(result.incident.coordinator?.id, 'admin')
  assert.equal(result.updates[0]!.note, log.note)
})
