import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { Permission } from '../packages/contracts/model.ts'
import { incidentResponse } from '../packages/contracts/incident-response.ts'
import {
  actionText,
  updateLimit,
  historyLimit,
  actionLimit,
  reviewLimit,
} from '../packages/contracts/incident-review.ts'
import { executeCommand } from '../apps/server/commands.ts'
import { Runs } from '../apps/server/runs.ts'
import { createServer } from '../apps/server/server.ts'
import { Plugins } from '../apps/server/plugins.ts'
import { page, pageQuery, links } from '../apps/server/views.ts'
import { incidentSnapshot } from '../apps/server/incident-review.ts'
import { acceptAlerts } from '../apps/server/incidents.ts'
import { scenario, loopback, testKey, sampleBrief } from './fixtures.ts'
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

const improvement = { title: 'Paginate downloads', owner: 'developer', due: '2026-12-11' }
const review = {
  type: 'incident.review',
  impact: 'five shops',
  causeStatus: 'confirmed',
  cause: 'private review',
  recovery: 'test passed',
  actions: [improvement],
}
const action = {
  type: 'incident.action',
  action: 'A-1',
  note: 'evidence',
  change: { kind: 'report' },
}
test('only resolved incidents have a review, revisions retain prior facts and cannot silently remove corrective actions', (t) => {
  const { send, list, read, resolve, ref, act, newCase } = setup(t)
  assert.throws(() => send(review), /先确认/)
  resolve()
  for (let i = 0; i < 3; i++) newCase()
  assert.equal(list('awaitingReview').items.length, 1)
  assert.equal(list('corrective').total, 0)
  assert.throws(() => pageQuery.parse({ kind: 'requirement', scope: 'corrective' }))
  assert.throws(() => send(review, 'developer'), { statusCode: 403 })
  for (const input of [
    { impact: ' ' },
    { cause: ' ' },
    { recovery: '' },
    { reason: 'first' },
    { actions: [] },
    { noAction: 'no' },
    { actions: [{ ...improvement, owner: 'viewer' }] },
    { actions: [{ ...improvement, due: '2026-11-30' }] },
    { actions: [{ ...improvement, due: '2026-12-32' }] },
    { actions: [{ ...improvement, title: 'x\ny' }] },
    { causeStatus: 'investigating', actions: [], noAction: 'none' },
  ])
    assert.throws(() => send({ ...review, ...input }))
  const start = { ...ref(), ...review }
  const key = randomUUID()
  const first = act(start, 'operator', key)
  assert.deepEqual(act(start, 'operator', key), first)
  assert.equal(list('awaitingReview').total, 0)
  assert.equal(list('corrective').total, 1)
  assert.equal(list('mine', 'developer').total, 1)
  assert.equal(list('mine', 'operator').total, 0)
  assert.ok(!JSON.stringify(list('resolved')).includes(review.cause))
  const original = read()
  assert.deepEqual(original.incident.review, {
    revision: 1,
    pending: 1,
    actions: 1,
    due: improvement.due,
    owners: ['developer'],
  })
  assert.throws(() => send(review), /修订理由/)
  assert.throws(
    () => send({ ...review, reason: 'change', actions: [], noAction: 'deleted' }),
    /理由/,
  )
  assert.deepEqual(read(), original)
  send({
    ...review,
    cause: 'new evidence',
    reason: 'logs verified',
    actions: [{ ...improvement, title: 'Throttle', owner: 'product', due: '2026-12-01' }],
  })
  const current = read()
  assert.deepEqual(current.reviews[0], original.reviews[0])
  assert.deepEqual(current.reviews[1]?.added, ['A-2'])
  assert.deepEqual(current.actions[0], original.actions[0])
  assert.equal(current.incident.review?.due, '2026-12-01')
  assert.equal(list('mine', 'product').total, 1)
})
test('review with no corrective work requires a justification, and a new investigation must have an open action', (t) => {
  const { send, read, resolve } = setup(t)
  resolve()
  send({ ...review, actions: [], noAction: 'upstream service retired' })
  assert.equal(read().incident.review?.pending, 0)
  const fix = { ...review, causeStatus: 'investigating', reason: 'reopened upstream' }
  send(fix)
  for (const kind of ['waive', 'verify'])
    assert.throws(() => send({ ...action, change: { kind } }), /待查/)
  send({ ...review, reason: 'reproduced', actions: [] })
  send({ ...action, change: { kind: 'verify' } })
  assert.throws(() => send({ ...fix, actions: [] }), /排查任务/)
  assert.equal(read().reviews.length, 3)
})
test('assignee evidence needs current ownership, decision history survives reassignment, waiver, reopening and verification', (t) => {
  const { send, read, resolve, ref, act, member, list } = setup(t)
  resolve()
  send(review)
  const input = { ...ref(), ...action },
    key = randomUUID()
  for (const who of ['operator', 'admin', 'product', 'viewer'] as const)
    assert.throws(() => act(input, who), { statusCode: 403 })
  const result = act(input, 'developer', key)
  assert.deepEqual(act(input, 'developer', key), result)
  const verify = { ...action, change: { kind: 'verify' } }
  assert.throws(() => send(verify, 'developer'), { statusCode: 403 })
  assert.throws(() => send({ ...verify, note: '' }))
  member('developer').roles = ['viewer']
  assert.throws(() => act(input, 'developer', key), { statusCode: 403 })
  assert.throws(() => send(action, 'developer'), { statusCode: 403 })
  const assign = { ...action, change: { kind: 'assign', owner: 'product', due: '2026-12-12' } }
  assert.throws(() => send({ ...assign, change: { ...assign.change, owner: 'viewer' } }))
  send(assign)
  assert.throws(() => send(assign), /更改/)
  member('developer').roles = ['developer']
  assert.throws(() => act(input, 'developer', key), { statusCode: 403 })
  assert.equal(list('mine', 'developer').total, 0)
  assert.equal(list('mine', 'product').total, 1)
  send(action, 'product')
  send({ ...action, change: { kind: 'waive' } })
  assert.equal(read().actions[0]?.status, 'waived')
  assert.throws(() => send(verify), { statusCode: 409 })
  assert.throws(() => send(action, 'product'), { statusCode: 409 })
  assert.equal(list('mine', 'product').total, 0)
  send({ ...action, change: { kind: 'reopen' } })
  assert.equal(list('mine', 'product').total, 1)
  send(verify)
  const done = read()
  assert.equal(list('corrective').total, 0)
  assert.equal(done.actions[0]?.status, 'verified')
  assert.equal(done.actions[0]?.initial.owner.id, 'developer')
  assert.equal(done.actions[0]?.owner.id, 'product')
  assert.deepEqual(
    done.actions[0]?.history.map((x) => x.kind),
    ['report', 'assign', 'report', 'waive', 'reopen', 'verify'],
  )
  assert.deepEqual(done.incident.review, { revision: 1, pending: 0, actions: 1, owners: [] })
})
test('history and review limits reserve a path to close the incident follow-up', (t) => {
  const { send, resolve, read } = setup(t)
  resolve()
  send({
    ...review,
    actions: Array.from({ length: actionLimit }, (_, i) => ({
      ...improvement,
      title: 'Action ' + i,
    })),
  })
  assert.throws(() => send({ ...review, reason: 'add' }), /上限/)
  const update = { ...review, actions: [], reason: 'edit' }
  for (let i = 1; i < reviewLimit - 1; i++) send(update)
  assert.throws(() => send({ ...update, causeStatus: 'investigating' }), /最后/)
  send(update)
  assert.throws(() => send(update), /上限/)
  for (let i = 1; i < historyLimit; i++) send(action, 'developer')
  assert.throws(() => send(action, 'developer'), /上限/)
  send({ ...action, change: { kind: 'verify' } })
  assert.throws(() => send({ ...action, change: { kind: 'reopen' } }), /上限/)
  assert.equal(read().actions[0]?.history.length, historyLimit)
})

const follow = { type: 'incident.followUp', content: 'actions' }
test('a corrective inbox snapshot contains only the reviewed, still open titles and dates, with a traceable product link', (t) => {
  const { send, resolve, ref, act, read, store, req, ctx, id } = setup(t)
  assert.throws(() => send(follow), /待整改/)
  send(log)
  resolve()
  assert.throws(() => send(follow), /待整改/)
  send({ ...review, actions: [improvement, { ...improvement, title: 'Add workload test' }] })
  const stale = { ...follow, ...ref() }
  send({ ...action, change: { kind: 'verify' } })
  assert.throws(() => act(stale), { statusCode: 409 })
  assert.throws(() => send(follow, 'developer'), { statusCode: 403 })
  const preview = actionText(read().actions)
  assert.equal(preview, '事件整改跟进\nA-2 · Add workload test（截止 2026-12-11 UTC）')
  const key = randomUUID(),
    body = { ...follow, ...ref() }
  const receipt = act(body, 'operator', key)
  assert.deepEqual(act(body, 'operator', key), receipt)
  const entry = store.get('ONE', 'intake', read().incident.intake!)
  assert.equal(entry.text, preview)
  assert.equal(entry.source, 'incident')
  assert.equal(entry.externalId, id)
  assert.ok(!/private|operator|developer|Paginate|DB throughput/.test(JSON.stringify(entry)))
  assert.throws(() => send({ type: 'incident.followUp' }), /已生成/)
  const { id: child } = act(
    {
      type: 'requirement.create',
      value: sampleBrief,
      items: [entry.id],
    },
    'product',
  )
  assert.equal(links(ctx(), req).items[0]?.id, child)
  assert.equal(links(ctx(), child).items[0]?.subject, id)
  send({ ...action, action: 'A-2', change: { kind: 'waive' } })
  assert.equal(store.get('ONE', 'intake', entry.id).text, preview)
  assert.equal(store.count('ONE', 'intake'), 1)
})
test('no existing incident follow-up is ever replaced by a later action snapshot', (t) => {
  const { send, resolve, read, store } = setup(t)
  send({ type: 'incident.followUp' })
  const previous = store.get('ONE', 'intake', read().incident.intake!)
  resolve()
  send(review)
  assert.throws(() => send(follow), /已生成/)
  assert.deepEqual(store.get('ONE', 'intake', previous.id), previous)
})
