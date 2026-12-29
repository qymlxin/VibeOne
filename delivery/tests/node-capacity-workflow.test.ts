import assert from 'node:assert/strict'
import test from 'node:test'
import { digest } from '../apps/server/config.ts'
import { createServer } from '../apps/server/server.ts'
import { Probes, measure, resourceRevision } from '../apps/server/probes.ts'
import { Monitors, monitorView } from '../apps/server/monitor.ts'
import { healthChecks } from '../apps/server/metrics.ts'
import { readEvidence } from '../apps/server/evidence.ts'
import { deliverySnapshot } from '../packages/contracts/evidence.ts'
import { quality, artifact } from './build-fixture.ts'
import { fixture, testKey, loopback } from './fixtures.ts'
import { readyRelease } from './release-fixture.ts'
import { metrics, policy, privateNodeData } from './node-capacity-fixture.ts'

const node = {
  id: 'probe',
  name: 'Volume',
  owner: 'Ops',
  type: 'node',
  environment: 'stage',
  url: 'https://private.example/metrics',
  bearer: 'NODE_READ',
}
const privateData = new RegExp(privateNodeData.source + '|private.example|NODE_READ|test-only-')
const monitors = [{ id: 'probe', interval: 30, failures: 2, recoveries: 2, severity: 'warning' }]

test('opt-in configuration preserves legacy identity and binds the revision to one complete policy', (t) => {
  const setup = (patch: object = {}) =>
    fixture(t, { resources: [{ ...node, ...patch }] }).project.resources[0]!
  const old = setup()
  assert.deepEqual(old, node)
  assert.equal(resourceRevision(old), digest(JSON.stringify(old)))
  assert.equal(Object.hasOwn(old, 'capacity'), false)
  const current = setup({ capacity: policy })
  assert.notEqual(resourceRevision(current), resourceRevision(old))
  for (const patch of [
    { mountpoint: '/' },
    { minSpacePercent: 11 },
    { minMemoryPercent: 4 },
    { minInodesPercent: 12 },
  ])
    assert.notEqual(
      resourceRevision(current),
      resourceRevision(setup({ capacity: { ...policy, ...patch } })),
    )
  for (const patch of [
    { url: node.url + '?target=x' },
    { url: 'http://remote.example/' },
    { bearer: 'inline secret' },
    { capacity: { ...policy, mountpoint: '/*' } },
    { capacity: { ...policy, minSpacePercent: undefined } },
    { capacity: { ...policy, minMemoryPercent: 0 } },
    { capacity: { ...policy, command: 'ignored' } },
    { mount: '/' },
  ])
    assert.throws(() => setup({ capacity: policy, ...patch }), /Invalid config fields/)
})

test('legacy memory-only resources still work without filesystem gauges and reject partial HTTP success', async (t) => {
  let status = 200
  const url = await loopback(t, (_req, res) => {
    res.statusCode = status
    res.end('node_memory_MemTotal_bytes 1000\nnode_memory_MemAvailable_bytes 50\n')
  })
  const { project, config } = fixture(t, { resources: [{ ...node, url }] })
  const reading = await measure(config, project.resources[0]!)
  assert.equal(reading.status, 'healthy')
  assert.equal(reading.capacity, undefined)
  assert.equal(reading.summary, '可用内存 5.0% · 阈值 ≥ 5%')
  status = 206
  assert.equal((await measure(config, project.resources[0]!)).status, 'unknown')
})

test('manual node checks reject overrides before contact, enforce roles and redact private target data', async (t) => {
  let requests = 0
  const root = await loopback(t, (req, res) => {
    requests++
    if (req.headers.authorization !== 'Bearer ' + testKey('NODE_READ') || req.url !== '/metrics')
      return res.writeHead(401).end()
    res.setHeader('content-type', 'text/plain; version=0.0.4')
    res.end(metrics())
  })
  const { config, store } = fixture(t, {
    resources: [{ ...node, url: root + '/metrics', capacity: policy }],
  })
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
    { url: 'http://127.0.0.1' },
    { mountpoint: '/' },
    { device: 'vda' },
    { capacity: policy },
    { command: 'df' },
    { minSpacePercent: 0 },
    { bearer: 'token' },
  ]) {
    const response = await run(payload)
    assert.equal(response.statusCode, 400)
    assert.doesNotMatch(response.body, privateData)
  }
  assert.equal((await run({}, 'OPERATOR', base + '?mountpoint=/')).statusCode, 400)
  assert.equal((await run({}, 'VIEWER')).statusCode, 403)
  assert.equal(
    (await run({ id: 'ONE-1', version: 1 }, 'OPERATOR', base + '/preview')).statusCode,
    422,
  )
  assert.equal(requests, 0)
  for (const role of ['OPERATOR', 'DEVELOPER', 'REVIEWER']) {
    const read = await run({}, role)
    assert.equal(read.statusCode, 200)
    assert.equal(read.json().status, 'healthy')
    assert.equal(read.json().capacity?.spaceBp, 1000)
    assert.doesNotMatch(read.body, privateData)
  }
  assert.equal(requests, 3)
  const view = await app.inject({ url: '/api/projects/ONE/workspace', headers: headers('VIEWER') })
  assert.equal(view.statusCode, 200)
  assert.ok(!view.body.includes(root))
  assert.equal(view.json().resources[0]?.checksMount, true)
  assert.doesNotMatch(JSON.stringify(view.json().resources), privateData)
})

test('scheduled failures open one incident and only a fresh, same-policy manual proof can close the release after recovery', async (t) => {
  let body = metrics()
  const root = await loopback(t, (_req, res) => {
    res.setHeader('content-type', 'text/plain')
    res.end(body)
  })
  const run = readyRelease(t, {
    quality,
    resources: [{ ...node, url: root + '/metrics', capacity: policy }],
    monitors,
  })
  const { act, store, project, config, ctx, tick } = run
  const probes = new Probes()
  const scheduler = new Monitors(store, config, probes)
  const sample = async () => {
    tick(30_000)
    scheduler.tick()
    await scheduler.drain()
  }
  const view = () => monitorView(store, project, 'probe')!
  const inspect = () => probes.run(ctx('operator'), config, 'probe')
  const close = () => act({ type: 'release.close', evidence: 'Observed' })
  act({
    type: 'release.plan',
    environment: 'stage',
    artifact,
    fallback: 'orders:v1',
    strategy: 'Verify service and storage',
  })
  run.dispatch()
  const attempt = run.latest().attempts[0]!.id
  tick()
  act({ type: 'release.receipt', attempt, success: true, evidence: 'Applied' })
  await sample()
  assert.equal(view().samples.at(-1)?.status, 'healthy')
  assert.equal(store.count('ONE', 'probe'), 0)
  assert.throws(close, /健康结果/)
  body = metrics({ avail_bytes: 0 })
  await sample()
  assert.equal(view().samples.at(-1)?.status, 'unhealthy')
  assert.equal(store.count('ONE', 'incident'), 0)
  body = metrics({ filesystem: 0 })
  await sample()
  assert.equal(view().samples.at(-1)?.status, 'unknown')
  assert.equal(store.count('ONE', 'incident'), 1)
  const incident = view().incident!
  assert.equal(store.get('ONE', 'incident', incident).requirement, run.id)
  assert.equal((await inspect()).status, 'unknown')
  body = metrics()
  await sample()
  assert.equal((await inspect()).status, 'healthy')
  assert.throws(close, /未解决/)
  await sample()
  assert.equal(view().incident, undefined)
  assert.equal(store.get('ONE', 'incident', incident).status, 'resolved')
  assert.throws(close, /恢复后重新检查/)
  tick()
  await inspect()
  const binding = project.resources[0]!
  assert.ok(binding.type === 'node' && binding.capacity)
  binding.capacity.minSpacePercent = 9
  assert.deepEqual(healthChecks(store, project), ['unchecked'])
  assert.throws(close, /已变更/)
  binding.capacity.minSpacePercent = 10
  tick(600_001)
  assert.deepEqual(healthChecks(store, project), ['stale'])
  assert.throws(close, /健康结果/)
  const tentative = await inspect()
  for (const capacity of [
    null,
    { ...tentative.capacity, minMemoryPercent: 4 },
    { ...tentative.capacity, writable: false },
    { ...tentative.capacity, inodesBp: 799 },
  ]) {
    store.db
      .prepare(
        "UPDATE records SET body=json_set(body,'$.capacity',json(?)) WHERE kind='probe' AND id=?",
      )
      .run(JSON.stringify(capacity), tentative.id)
    assert.throws(close, /健康结果/)
  }
  tick()
  const fresh = await inspect()
  close()
  const evidence = readEvidence(ctx('viewer'), run.id)
  const snapshot = evidence.snapshot
  assert.equal(snapshot.recoveries.length, 1)
  const row = snapshot.observations[0]!
  assert.equal(row.id, fresh.id)
  assert.equal(row.attempt, attempt)
  assert.deepEqual(row.capacity, {
    resourceRevision: resourceRevision(binding),
    proof: fresh.capacity,
  })
  const altered = structuredClone(snapshot)
  Object.assign(altered.observations[0]!.capacity!.proof, { mountpoint: policy.mountpoint })
  assert.equal(deliverySnapshot.safeParse(altered).success, false)
  assert.doesNotMatch(
    JSON.stringify([
      snapshot,
      store.history('ONE'),
      store.list('ONE', 'probe'),
      store.list('ONE', 'incident'),
      view(),
    ]),
    privateData,
  )
})
