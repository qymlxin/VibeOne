import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { fixture, testKey, sampleBrief } from './fixtures.ts'
import { createServer } from '../apps/server/server.ts'
import { workerAccess, workerReport, workerPlan } from '../packages/contracts/worker-setup.ts'

const host = 'delivery.example'
const origin = 'https://' + host
const auth = (name: string) => ({ host, authorization: 'Bearer ' + testKey(name) })
const setup = '/api/projects/ONE/worker-setup'
const check = '/api/runners/ONE/check'
test('the private policy probe cannot acquire a lease or announce presence', async (t) => {
  const { config, store } = fixture(t, {
    runnerPolicy: { engines: ['codex'], readOnly: true, dailyStarts: 3 },
  })
  const app = await createServer({ config, store, origin })
  t.after(() => app.close())
  const get = (url: string, credential = 'USER_ADMIN') =>
    app.inject({ url, headers: auth(credential) })
  const post = (url: string, payload: object, key = 'RUNNER_KEY') =>
    app.inject({
      method: 'POST',
      url,
      headers: { ...auth(key), 'idempotency-key': randomUUID() },
      payload,
    })
  assert.equal((await get(check)).statusCode, 401)
  assert.equal((await get(setup, 'USER_VIEWER')).statusCode, 403)
  assert.equal((await get(setup, 'RUNNER_KEY')).statusCode, 401)
  const response = await get(check, 'RUNNER_KEY')
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.deepEqual(workerAccess.parse(response.json()), {
    format: 'io.vibeone.worker-access.v1',
    project: 'ONE',
    origin,
    readOnly: true,
    engines: ['codex'],
  })
  const data = () => get(setup).then((res) => workerReport.parse(res.json()))
  assert.deepEqual((await data()).engines, [
    { engine: 'codex', allowed: true, online: false },
    { engine: 'claude', allowed: false, online: false },
  ])
  const poll = '/api/runners/ONE/poll'
  const worker = { instance: 'existing', engines: ['codex', 'claude'] }
  for (const rejected of [
    { ...worker, readOnly: true },
    { ...worker, engines: ['codex'], readOnly: false },
  ]) {
    const denied = await post(poll, rejected)
    assert.equal(denied.statusCode, 409)
    assert.equal(denied.json().code, 'worker_policy_changed')
  }
  assert.equal((await data()).engines[0]!.online, false)
  assert.equal((await post(poll, worker)).body, 'null')
  const create = '/api/projects/ONE/commands'
  const { id } = (
    await post(
      create,
      { type: 'requirement.create', items: [], value: sampleBrief },
      'USER_PRODUCT',
    )
  ).json()
  const queued = await post(
    create,
    { type: 'run.queue', id, version: 1, role: 'analyst', engine: 'codex' },
    'USER_PRODUCT',
  )
  assert.equal(queued.statusCode, 200, queued.body)
  const before = store.db.prepare('SELECT total_changes() n').get()
  assert.equal((await get(check, 'RUNNER_KEY')).statusCode, 200)
  assert.deepEqual(store.db.prepare('SELECT total_changes() n').get(), before)
  assert.deepEqual(
    (await data()).engines.map((row) => row.online),
    [true, false],
  )
  assert.equal(store.count('ONE', 'run', 'queued'), 1)
  assert.equal(store.count('ONE', 'run', 'running'), 0)
  assert.equal((await post(poll, { ...worker, instance: 'different' })).statusCode, 409)
  assert.equal(
    (await post(poll, { ...worker, engines: ['codex'], readOnly: false })).statusCode,
    409,
  )
  assert.equal(store.count('ONE', 'run', 'queued'), 1)
  assert.equal(
    (await post(poll, { ...worker, engines: ['codex'], readOnly: true })).json().requirement,
    id,
  )
})
test('setup receipts are scoped to successful usage-bearing starts in the 30-day UTC window', async (t) => {
  let at = '2028-03-01T03:04:05.000Z'
  const { config, store, member } = fixture(t, {}, () => at)
  const app = await createServer({ config, store, origin })
  t.after(() => app.close())
  const make = (
    n: number,
    startedAt: string,
    pair = true,
    p = 'ONE',
    engine: 'codex' | 'claude' = 'codex',
    ok = true,
  ) => {
    store.insert(p, 'run', {
      requirement: p + '-' + n,
      role: 'reviewer',
      revision: 1,
      engine,
      requester: member('reviewer'),
      instruction: 'hidden prompt',
      steps: [],
      status: ok ? 'succeeded' : 'failed',
      startedAt,
      finishedAt: at,
      result: { summary: 'hidden response', ...(pair ? { usage: { input: 0, output: 0 } } : {}) },
    })
  }
  store.atomic(() => {
    make(1, '2028-02-01T00:00:00.000Z')
    make(2, '2028-01-31T23:59:59.999Z')
    make(3, at, false)
    make(4, at, true, 'TWO')
    make(5, at, true, 'ONE', 'claude', false)
    make(6, '2028-03-02T00:00:00.000Z')
  })
  const read = async () => {
    const res = await app.inject({ url: setup, headers: auth('USER_ADMIN') })
    assert.equal(res.statusCode, 200, res.body)
    assert.equal(res.headers['cache-control'], 'no-store')
    assert.doesNotMatch(res.body, /hidden|RUNNER_KEY|test-only|input|output/)
    return workerReport.parse(res.json())
  }
  const data = await read()
  assert.deepEqual(data.engines[0]?.success, { role: 'reviewer', requirement: 'ONE-1', at })
  assert.equal(data.engines[0]?.online, false)
  assert.equal(data.engines[1]?.success, undefined)
  at = '2028-03-02T00:00:00.000Z'
  assert.equal((await read()).engines[0]?.success, undefined)
})
test('worker handoff rejects private settings, repeated targets and origins outside the transport policy', () => {
  const plan = {
    format: 'io.vibeone.worker.v1',
    origin,
    project: 'ONE',
    engines: ['claude', 'codex'],
    readOnly: true,
    demo: false,
  }
  workerPlan.parse(plan)
  workerPlan.parse({ ...plan, origin: 'http://[::1]:4318' })
  for (const bad of [
    { engines: [] },
    { engines: ['claude', 'claude'] },
    { engines: ['unspecified'] },
    { origin: 'http://example.com' },
    { origin: origin + '/' },
    { origin: 'https://admin@example.com' },
    { origin: 'file:///tmp' },
    { repository: '/tmp' },
    { key: 'hidden' },
    { demo: undefined },
  ])
    assert.throws(() => workerPlan.parse({ ...plan, ...bad }))
})
