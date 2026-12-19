import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { compileConnections, connectionInventory } from '../apps/server/connections.ts'
import { loadConfig } from '../apps/server/config.ts'
import { createServer } from '../apps/server/server.ts'
import { Plugins } from '../apps/server/plugins.ts'
import { verifyRequest, type CloudEvent } from '../packages/plugin-sdk/src/events.ts'
import { makePlan } from '../packages/contracts/connections.ts'
import { settings, testKey, loopback, fixture, sampleBrief } from './fixtures.ts'
import { operation } from './connections-fixture.ts'

test('iteration notifications are opt-in in the form and the reviewed host plan', (t) => {
  const { project } = fixture(t)
  const install = (events?: string) =>
    compileConnections(
      project,
      makePlan(connectionInventory(project), [
        operation('subscription', events === undefined ? {} : { events }),
      ]),
    )
  assert.deepEqual(install().updated.subscriptions[0]?.events, ['release', 'incident'])
  assert.deepEqual(install('iteration').updated.subscriptions[0]?.events, ['iteration'])
  assert.deepEqual(install('release,iteration').updated.subscriptions[0]?.events, [
    'release',
    'iteration',
  ])
  assert.throws(() => install('iteration,iteration'))
  assert.throws(() => install('iteration.close'))
  assert.deepEqual(project.subscriptions, [])
})
test('signed iteration changes reach only their registered loopback receiver with private data removed and retry identity preserved', async (t) => {
  let now = Date.now()
  let signingKey = ''
  const received: {
    event: CloudEvent<{ actor: string; sequence: number; requirement?: string }>
    raw: string
    key: string
  }[] = []
  const url = await loopback(t, async (req, res) => {
    const parts = []
    for await (const part of req) parts.push(part)
    const raw = Buffer.concat(parts)
    const headers = req.headers
    if (
      req.method !== 'POST' ||
      headers['content-type'] !== 'application/cloudevents+json' ||
      !verifyRequest(
        raw,
        String(headers['x-vibeone-timestamp']),
        String(headers['x-vibeone-signature']),
        signingKey,
      )
    ) {
      res.writeHead(401).end()
      return
    }
    const event = JSON.parse(raw.toString('utf8'))
    const fail =
      event.type === 'io.vibeone.iteration.close' && !received.some((r) => r.event.id === event.id)
    received.push({ event, key: String(headers['idempotency-key']), raw: raw.toString('utf8') })
    res.writeHead(fail ? 503 : 204).end()
  })
  const { project, store } = fixture(t, {}, () => new Date(now).toISOString())
  const draft = makePlan(connectionInventory(project), [
    operation('subscription', { id: 'calendar', name: 'Cycle', url, events: 'iteration' }),
    operation('subscription', { id: 'defaults', name: 'Delivery', url }),
  ])
  const { review, updated } = compileConnections(project, draft)
  assert.deepEqual(review.issues, [])
  const config = loadConfig({ users: settings().users, projects: [updated] }, testKey)
  const active = config.projects[0]!
  active.members.find((m) => m.id === 'product')!.name = 'CONFIDENTIAL PERSON'
  signingKey = config.secret(active.subscriptions.find((s) => s.id === 'calendar')!.signingKey)
  const app = await createServer({ config, store, origin: 'https://work.internal' })
  t.after(() => app.close())
  // Manual drain lets the test move only the delivery clock, with no background jobs.
  const plugins = new Plugins(config, store)
  const request = async (path: string, payload?: unknown, key = testKey('USER_PRODUCT')) =>
    app.inject({
      url: '/api/projects/ONE/' + path,
      method: payload ? 'POST' : 'GET',
      payload: payload as object | undefined,
      headers: {
        host: 'work.internal',
        authorization: 'Bearer ' + key,
        'idempotency-key': randomUUID(),
      },
    })
  const act = async (payload: unknown) => {
    const response = await request('commands', payload)
    assert.equal(response.statusCode, 200)
    return response.json()
  }
  const value = {
    name: 'CONFIDENTIAL ITERATION',
    goal: 'CONFIDENTIAL OBJECTIVE',
    start: '2099-12-04',
    end: '2099-12-06',
  }
  const create = { type: 'iteration.create', value }
  const enqueue = store.onEvent
  store.onEvent = (event) => {
    enqueue?.(event)
    throw Error('abort')
  }
  assert.equal((await request('commands', create)).statusCode, 500)
  store.onEvent = enqueue
  assert.equal(store.count('ONE', 'delivery'), 0)
  assert.equal(store.count('ONE', 'iteration'), 0)
  store.atomic(() => {
    store.event('OTHER', active.members[0]!, {
      type: 'iteration.close',
      subject: 'foreign',
      note: 'PRIVATE',
    })
    store.event('ONE', active.members[0]!, {
      type: 'iterations.close',
      subject: 'wrong',
      note: 'PRIVATE',
    })
  })
  const source = await act(create)
  const target = await act({
    ...create,
    value: { ...value, name: 'CONFIDENTIAL NEXT', end: '2099-12-09' },
  })
  const adjusted = await act({
    type: 'iteration.update',
    ...source,
    value: { ...value, goal: 'CONFIDENTIAL UPDATE' },
  })
  const work = await act({
    type: 'requirement.create',
    value: { ...sampleBrief, title: 'CONFIDENTIAL REQUIREMENT' },
    items: [],
  })
  const revised = await act({
    type: 'iteration.add',
    ...adjusted,
    items: [{ id: work.id, version: work.version }],
  })
  const route = 'iterations/' + source.id
  const limited = await act({
    type: 'iteration.capacity',
    ...revised,
    owner: 'developer',
    limit: 1,
    stamp: (await request(route)).json().workload.stamp,
    reason: 'CONFIDENTIAL SCHEDULE',
  })
  const report = (await request(route)).json()
  await act({
    type: 'iteration.close',
    ...limited,
    destination: target,
    snapshot: report.snapshot,
    reason: 'CONFIDENTIAL HANDOFF',
  })
  assert.equal((await request(route, undefined, signingKey)).statusCode, 401)
  assert.equal(store.count('OTHER', 'delivery'), 0)
  const queue = store.list('ONE', 'delivery')
  assert.equal(queue.length, 8)
  assert.ok(
    queue.every((d) => d.subscription === 'calendar' && !d.event.note && !d.event.actor.name),
  )
  assert.doesNotMatch(
    JSON.stringify(queue),
    /CONFIDENTIAL|developer|2099-12|PRIVATE|test-only|http:/,
  )
  await plugins.drain()
  assert.equal(store.count('ONE', 'delivery', 'delivered'), 7)
  assert.equal(store.count('ONE', 'delivery', 'queued'), 1)
  now += 11000
  await plugins.drain()
  assert.equal(store.count('ONE', 'delivery', 'delivered'), 8)
  assert.equal(received.length, 9)
  const ordered = received.sort((a, b) => a.event.data.sequence - b.event.data.sequence)
  assert.deepEqual(
    ordered.map((r) => r.event.type),
    ['create', 'create', 'update', 'add', 'capacity', 'receive', 'move', 'close', 'close'].map(
      (s) => 'io.vibeone.iteration.' + s,
    ),
  )
  assert.equal(ordered[4]?.event.subject, source.id)
  assert.deepEqual(ordered[7], ordered[8])
  for (const { event, key, raw } of ordered) {
    assert.equal(event.source, '/vibeone/projects/ONE')
    assert.equal(event.id, 'ONE-' + event.data.sequence)
    assert.equal(event.id, key)
    assert.equal(event.data.actor, 'product')
    assert.ok([source.id, target.id].includes(event.subject))
    assert.doesNotMatch(raw, /CONFIDENTIAL|developer|2099-12|PRIVATE|test-only|http:/)
    const linked = /\.(?:add|move)$/.test(event.type)
    assert.deepEqual(
      Object.keys(event.data).sort(),
      linked ? ['actor', 'requirement', 'sequence'] : ['actor', 'sequence'],
    )
    if (linked) assert.equal(event.data.requirement, work.id)
  }
})
