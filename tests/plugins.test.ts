import test from 'node:test'
import assert from 'node:assert/strict'
import { event, signedRequest, verifyRequest } from '../packages/plugin-sdk/src/index.ts'
import { Plugins } from '../apps/server/plugins.ts'
import { fixture, loopback, testKey } from './fixtures.ts'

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
