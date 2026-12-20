import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from '../apps/server/server.ts'
import { Probes, resourceRevision } from '../apps/server/probes.ts'
import { Monitors, monitorView } from '../apps/server/monitor.ts'
import { healthChecks } from '../apps/server/metrics.ts'
import { previewRuntime } from '../apps/server/telemetry.ts'
import { readEvidence } from '../apps/server/evidence.ts'
import { observationBlocks } from '../apps/server/releases.ts'
import { deliverySnapshot } from '../packages/contracts/evidence.ts'
import { fixture, loopback, testKey } from './fixtures.ts'
import { readyRelease } from './release-fixture.ts'
import { artifact, quality } from './build-fixture.ts'
import { limit, endTime, matrix, windowPolicy, privateProm } from './prometheus-fixture.ts'

const target = {
  id: 'probe',
  type: 'prometheus',
  url: 'https://metrics.example',
  owner: 'Ops',
  name: 'Orders',
  environment: 'stage',
  bearer: 'PROM_READ',
  ...limit,
  window: windowPolicy,
}
const monitors = [{ id: 'probe', interval: 30, failures: 2, recoveries: 2, severity: 'warning' }]

async function source(t: TestContext) {
  let mode: 'healthy' | 'partial' | 'dip' = 'healthy'
  let hits = 0
  const url = await loopback(t, async (req, res) => {
    hits++
    if (
      req.method !== 'POST' ||
      req.url !== '/api/v1/query' ||
      req.headers.authorization !== 'Bearer ' + testKey('PROM_READ')
    )
      return res.writeHead(403).end('private-error')
    let body = ''
    for await (const chunk of req) body += chunk
    const result = matrix(Number(new URLSearchParams(body).get('time')) * 1000)
    if (mode === 'partial') Object.assign(result, { warnings: ['private-error'] })
    if (mode === 'dip') result.data.result[1]!.values[1]![1] = '0'
    res.writeHead(200, {
      'content-type': 'application/json',
      date: new Date(Date.now()).toUTCString(),
    })
    res.end(JSON.stringify(result))
  })
  return {
    url,
    set: (state: typeof mode) => {
      mode = state
    },
    count: () => hits,
  }
}

test('configuration keeps instant mode intact, requires an explicit single mode and binds selector, limits and destination', (t) => {
  const read = (patch: object = {}) =>
    fixture(t, { resources: [{ ...target, ...patch }] }).project.resources[0]!
  const current = read()
  const legacy = read({ window: undefined, query: 'min(up{job="orders"})' })
  assert.doesNotMatch(JSON.stringify(legacy), /window|labels/)
  for (const patch of [
    { query: 'min(up)' },
    { window: undefined },
    { window: undefined, query: ' ' },
    { url: 'https://metrics.example/?time=0' },
    { url: 'http://remote.example:9090' },
    { window: { ...windowPolicy, metric: 'sum(up)' } },
    { window: { ...windowPolicy, labels: [] } },
    { window: { ...windowPolicy, step: 1 } },
    { window: { ...windowPolicy, expectedSeries: 0 } },
    { threshold: NaN },
    { threshold: '1' },
    { operator: 'regexp' },
  ])
    assert.throws(() => read(patch), /Invalid config fields/)
  for (const patch of [
    { url: 'https://other.example' },
    { threshold: 1 },
    { operator: 'lte' },
    { window: { ...windowPolicy, seconds: 120 } },
    { window: { ...windowPolicy, labels: [{ name: 'job', value: 'different' }] } },
    { window: { ...windowPolicy, metric: 'other' } },
    { window: { ...windowPolicy, maxGapSeconds: 18 } },
    { window: { ...windowPolicy, expectedSeries: 1 } },
    { bearer: 'OTHER_READ' },
  ])
    assert.notEqual(resourceRevision(current), resourceRevision(read(patch)))
})

test('manual Prometheus probes enforce access and reject expression, time, credentials and destination overrides', async (t) => {
  const remote = await source(t)
  const { config, store } = fixture(t, { resources: [{ ...target, url: remote.url }] })
  const app = await createServer({ config, store, origin: 'https://work.example' })
  t.after(() => app.close())
  const headers = (role: string) => ({
    host: 'work.example',
    authorization: 'Bearer ' + testKey('USER_' + role),
  })
  const base = '/api/projects/ONE/probes/probe'
  const run = (payload: object = {}, role = 'OPERATOR', url = base) =>
    app.inject({ method: 'POST', url, headers: headers(role), payload })
  for (const payload of [
    { query: 'private-expression' },
    { time: 1 },
    { url: target.url },
    { labels: { a: 'b' } },
    { window: windowPolicy },
    { threshold: 0 },
    { bearer: 'inbound-token' },
  ]) {
    const response = await run(payload)
    assert.equal(response.statusCode, 400)
    assert.doesNotMatch(response.body, privateProm)
  }
  assert.equal((await run({}, 'OPERATOR', base + '?query=up')).statusCode, 400)
  assert.equal((await run({}, 'VIEWER')).statusCode, 403)
  assert.equal(
    (await run({ id: 'ONE-1', version: 1 }, 'OPERATOR', base + '/preview')).statusCode,
    422,
  )
  assert.equal(remote.count(), 0)
  for (const role of ['REVIEWER', 'DEVELOPER', 'OPERATOR']) {
    const response = await run({}, role)
    assert.equal(response.statusCode, 200)
    assert.equal(response.json().status, 'healthy')
    assert.equal(response.json().prometheus.samples, 8)
    assert.doesNotMatch(response.body, privateProm)
  }
  assert.equal(remote.count(), 3)
  const view = await app.inject({ url: '/api/projects/ONE/workspace', headers: headers('VIEWER') })
  assert.equal(view.statusCode, 200)
  assert.equal(view.json().resources[0].windowSeconds, windowPolicy.seconds)
  assert.ok(!view.body.includes(remote.url))
  assert.doesNotMatch(view.body, privateProm)
})

async function observed(t: TestContext) {
  let clock = endTime
  t.mock.method(Date, 'now', () => clock)
  const remote = await source(t)
  const s = readyRelease(t, { quality, resources: [{ ...target, url: remote.url }], monitors })
  const { act, ctx, store, project, config } = s
  const step = (ms: number) => {
    s.tick(ms)
    clock += ms
  }
  const probes = new Probes()
  const scheduler = new Monitors(store, config, probes)
  const inspect = () => probes.run(ctx('operator'), config, 'probe')
  const sample = async () => {
    step(30_000)
    scheduler.tick()
    await scheduler.drain()
  }
  const view = () => monitorView(store, project, 'probe')!
  const close = () => act({ type: 'release.close', evidence: 'Verified continuous coverage' })
  act({
    type: 'release.plan',
    artifact,
    fallback: 'orders:v1',
    environment: 'stage',
    strategy: 'Verify availability',
  })
  s.dispatch()
  const attempt = s.latest().attempts[0]!.id
  act({ type: 'release.receipt', attempt, success: true, evidence: 'Applied' })
  return { ...s, remote, step, inspect, sample, view, close, attempt }
}

test('full observation begins strictly after the receipt and rollback is available while waiting', async (t) => {
  const s = await observed(t)
  s.step(60_000)
  assert.equal((await s.inspect()).status, 'healthy')
  assert.throws(s.close, /2026-12-19 12:01:01 UTC/)
  s.step(1000)
  assert.throws(s.close, /变更前/)
  await s.inspect()
  assert.deepEqual(observationBlocks(s.store, s.project, s.read()), [])
  s.step(60_001)
  assert.equal(healthChecks(s.store, s.project)[0], 'stale')
  assert.equal(previewRuntime(s.ctx(), s.read())?.summary.checks[0]?.stale, true)
  assert.throws(s.close, /过期/)
  s.remote.set('dip')
  assert.equal((await s.inspect()).status, 'unhealthy')
  assert.throws(s.close, /有效期 60 秒/)
  s.act({ type: 'release.rollback', reason: 'An earlier sample violated the threshold' })
  assert.equal(s.latest().state, 'rollbackRequested')
})

test('a new full window is required after scheduled recovery and only redacted evidence is frozen', async (t) => {
  const s = await observed(t)
  const { sample, remote, store, project, view, inspect, step, close } = s
  await sample()
  await sample()
  step(1000)
  assert.equal(store.count('ONE', 'probe'), 0)
  assert.equal(view().samples.at(-1)!.status, 'healthy')
  assert.throws(close, /重新检查/)
  remote.set('dip')
  await sample()
  assert.equal(view().samples.at(-1)!.status, 'unhealthy')
  remote.set('partial')
  await sample()
  assert.equal(view().samples.at(-1)!.status, 'unknown')
  const incident = view().incident!
  assert.equal(store.get('ONE', 'incident', incident).requirement, s.id)
  remote.set('healthy')
  await sample()
  await inspect()
  assert.throws(close, /未解决/)
  await sample()
  assert.equal(view().incident, undefined)
  step(1000)
  await inspect()
  assert.throws(close, /完整观察 60 秒/)
  step(60_000)
  assert.throws(close, /变更前/)
  const tentative = await inspect()
  const binding = project.resources[0]!
  assert.ok(binding.type === 'prometheus' && binding.window)
  binding.window.expectedSeries = 1
  assert.equal(healthChecks(store, project)[0], 'unchecked')
  assert.throws(close, /已变更/)
  binding.window.expectedSeries = 2
  for (const proof of [
    null,
    { ...tentative.prometheus, threshold: 0.5 },
    { ...tentative.prometheus, samples: 1 },
    { ...tentative.prometheus, worst: 0 },
  ]) {
    store.db
      .prepare(
        "UPDATE records SET body=json_set(body,'$.prometheus',json(?)) WHERE kind='probe' AND id=?",
      )
      .run(JSON.stringify(proof), tentative.id)
    assert.throws(close, /策略匹配/)
  }
  step(1000)
  const current = await inspect()
  const preview = previewRuntime(s.ctx(), s.read())
  close()
  const { snapshot } = readEvidence(s.ctx('viewer'), s.id)
  assert.equal(snapshot.recoveries.length, 1)
  const row = snapshot.observations[0]!
  assert.equal(row.id, current.id)
  assert.equal(row.attempt, s.attempt)
  assert.deepEqual(row.prometheus, {
    resourceRevision: resourceRevision(binding),
    proof: current.prometheus,
  })
  const changed = structuredClone(snapshot)
  Object.assign(changed.observations[0]!.prometheus!.proof, { labels: windowPolicy.labels })
  assert.equal(deliverySnapshot.safeParse(changed).success, false)
  const exposed = JSON.stringify([
    store.history('ONE'),
    store.list('ONE', 'probe'),
    store.list('ONE', 'incident'),
    snapshot,
    view(),
    preview,
  ])
  assert.doesNotMatch(exposed, privateProm)
  assert.ok(!exposed.includes(remote.url))
})
