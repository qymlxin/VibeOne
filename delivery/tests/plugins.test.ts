import test from 'node:test'
import assert from 'node:assert/strict'
import { event, signedRequest, verifyRequest } from '../packages/plugin-sdk/src/index.ts'
import { Plugins } from '../apps/server/plugins.ts'
import { Runs } from '../apps/server/runs.ts'
import { fixture, loopback, testKey, scenario } from './fixtures.ts'

test('extension signatures bind the exact payload and timestamp', () => {
  const key = testKey('SIGN')
  const { body, headers } = signedRequest(
    event('ONE', '1', 'test', 'record', new Date().toISOString(), { test: true }),
    key,
  )
  const at = headers['x-vibeone-timestamp'],
    sig = headers['x-vibeone-signature']
  assert.ok(verifyRequest(Buffer.from(body), at, sig, key))
  assert.equal(verifyRequest(body + ' ', at, sig, key), false)
  assert.equal(verifyRequest(body, at, sig, key, Date.now() + 310000), false)
  assert.equal(verifyRequest(body, at, 'wrong', key), false)
})
test('filtered CloudEvents leave transactionally, retry with a stable id and never include private notes', async (t) => {
  let now = Date.now()
  const received: string[] = []
  const url = await loopback(t, async (req, res) => {
    const chunks = []
    for await (const part of req) chunks.push(part)
    const raw = Buffer.concat(chunks)
    const h = req.headers
    if (
      !verifyRequest(
        raw,
        String(h['x-vibeone-timestamp']),
        String(h['x-vibeone-signature']),
        testKey('SIGN'),
      )
    ) {
      res.writeHead(401).end()
      return
    }
    received.push(raw.toString())
    res.writeHead(received.length === 1 ? 503 : 204).end()
  })
  const { store, member, config } = fixture(
    t,
    { subscriptions: [{ id: 'ext', name: 'Example', events: ['task'], url, signingKey: 'SIGN' }] },
    () => new Date(now).toISOString(),
  )
  const plugins = new Plugins(config, store)
  const emit = (type: string) =>
    store.event('ONE', member('operator'), { type, subject: 'ONE-1', note: 'sensitive' })
  assert.throws(() =>
    store.atomic(() => {
      emit('task.move')
      throw Error('abort')
    }),
  )
  assert.equal(store.count('ONE', 'delivery'), 0)
  store.atomic(() => {
    emit('task.move')
    emit('run.queued')
  })
  assert.equal(store.count('ONE', 'delivery'), 1)
  await Promise.all([plugins.drain(), plugins.drain()])
  assert.equal(store.count('ONE', 'delivery', 'queued'), 1)
  await plugins.drain()
  assert.equal(received.length, 1)
  now += 15_000
  await plugins.drain()
  assert.equal(store.count('ONE', 'delivery', 'delivered'), 1)
  assert.equal(received.length, 2)
  assert.equal(received[0], received[1])
  assert.equal(JSON.parse(received[0]!).type, 'io.vibeone.task.move')
  assert.doesNotMatch(received[0]!, /sensitive/)
})

test('retiring a project does not break lease expiry, old audit history or live subscriptions', async (t) => {
  let now = Date.now(),
    hooks = 0
  const url = await loopback(t, (_req, res) => {
    hooks++
    res.writeHead(204).end()
  })
  const configPatch = {
    subscriptions: [{ id: 'bus', name: 'Service', events: ['run'], url, signingKey: 'SIGN' }],
  }
  const { store, config, project, id, ctx } = scenario(t, configPatch, () =>
    new Date(now).toISOString(),
  )
  const runs = new Runs(store)
  runs.claim(project, 'worker', ['claude'])
  const run = store.atomic(() =>
    runs.command(ctx(), { type: 'run.queue', id, version: 1, engine: 'claude', role: 'analyst' }),
  )
  assert.ok(runs.claim(project, 'worker', ['claude']))
  config.projects = [{ ...project, id: 'NEXT' }]
  const plugins = new Plugins(config, store)
  now += 60_000
  runs.sweep()
  assert.equal(store.get('ONE', 'run', run.id).status, 'interrupted')
  assert.equal(store.history('ONE')[0]?.type, 'run.interrupted')
  assert.equal(store.count('ONE', 'delivery'), 0)
  store.atomic(() =>
    store.event(
      'NEXT',
      { id: 'worker', name: 'worker' },
      { type: 'run.queued', subject: 'example', note: 'example' },
    ),
  )
  await plugins.drain()
  assert.equal(hooks, 1)
  assert.equal(store.count('NEXT', 'delivery', 'delivered'), 1)
})
