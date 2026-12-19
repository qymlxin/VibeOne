import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from '../apps/server/server.ts'
import { Probes, resourceRevision } from '../apps/server/probes.ts'
import { Monitors, monitorView } from '../apps/server/monitor.ts'
import { healthChecks } from '../apps/server/metrics.ts'
import { previewRuntime } from '../apps/server/telemetry.ts'
import { observationBlocks } from '../apps/server/releases.ts'
import { readEvidence } from '../apps/server/evidence.ts'
import { deliverySnapshot } from '../packages/contracts/evidence.ts'
import { objectKinds, objectRoute, type ObjectTarget } from '../packages/contracts/kube-objects.ts'
import { bodyFor, targetFor } from './kube-objects-fixture.ts'
import { readyRelease } from './release-fixture.ts'
import { quality, artifact } from './build-fixture.ts'
import { fixture, testKey } from './fixtures.ts'

const origin = 'https://private-cluster.example:6443'
const resources = objectKinds.map((kind) => ({
  type: 'kubeobject',
  id: kind.toLowerCase(),
  name: kind,
  environment: 'stage',
  owner: 'Ops',
  url: origin,
  bearer: 'PROBE_' + kind.toUpperCase(),
  target: targetFor(kind),
}))
const monitors = resources.map(({ id }) => ({
  id,
  interval: 30,
  failures: 2,
  recoveries: 2,
  severity: 'warning',
}))
const environments = [
  {
    id: 'stage',
    name: 'Stage',
    production: false,
    delivery: 'manual',
    checks: resources.map((r) => r.id),
  },
]
const plan = {
  type: 'release.plan',
  environment: 'stage',
  artifact,
  fallback: 'orders:v1',
  strategy: 'Check storage, services and validation',
} as const
const privateValues = /private-|bbe88fd3|PROBE_STATEFULSET|test-only-/

function api(t: TestContext, makeBody: (target: ObjectTarget) => unknown) {
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push(url)
    const r = resources.find((r) => r.url + objectRoute(r.target).path === url)
    assert.ok(r)
    assert.equal(init.method, 'GET')
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer ' + testKey(r.bearer))
    const data = makeBody(r.target)
    return data
      ? Response.json(data, { headers: { date: new Date(Date.now()).toUTCString() } })
      : new Response('private-denied', { status: 403 })
  })
  return calls
}

test('object probes enforce workspace permissions and reject query or body overrides before contacting Kubernetes', async (t) => {
  const { config, store } = fixture(t, { resources, environments })
  const app = await createServer({ config, store, origin: 'https://work.example' })
  t.after(() => app.close())
  const calls = api(t, (target) => bodyFor(target))
  const headers = (role: string) => ({
    host: 'work.example',
    authorization: 'Bearer ' + testKey('USER_' + role),
  })
  const base = '/api/projects/ONE'
  const request = (id: string, payload: object = {}, role = 'OPERATOR') =>
    app.inject({ method: 'POST', url: base + '/probes/' + id, headers: headers(role), payload })
  for (const { id } of resources) {
    assert.equal((await request(id, {}, 'VIEWER')).statusCode, 403)
    assert.equal((await request(id + '?watch=1')).statusCode, 400)
    for (const bad of [
      { name: 'other' },
      { uid: 'fake' },
      { path: '/api' },
      { namespace: 'other' },
      { url: 'https://other.example' },
      { command: 'list' },
      { bearer: 'private-input' },
      { rejectUnauthorized: false },
    ]) {
      const r = await request(id, bad)
      assert.equal(r.statusCode, 400)
      assert.doesNotMatch(r.body, privateValues)
    }
    assert.equal((await request(id + '/preview', { id: 'ONE-1', version: 1 })).statusCode, 422)
  }
  assert.equal((await request('unknown')).statusCode, 404)
  assert.equal(calls.length, 0)
  for (const { id, target } of resources) {
    const r = await request(id, {}, 'REVIEWER')
    assert.equal(r.statusCode, 200)
    assert.equal(r.json().kubeObject?.kind, target.kind)
    assert.doesNotMatch(r.body, privateValues)
  }
  assert.equal(calls.length, 4)
  const summary = await app.inject({ url: base + '/workspace', headers: headers('VIEWER') })
  assert.equal(summary.statusCode, 200)
  assert.deepEqual(
    summary.json().resources.map((r: { objectKind: string }) => r.objectKind),
    objectKinds,
  )
  assert.doesNotMatch(summary.body, privateValues)
})

function run(t: TestContext, minutes = 60) {
  let clock = Date.parse('2026-12-12T18:05:00Z')
  t.mock.method(Date, 'now', () => clock)
  const s = readyRelease(t, {
    quality,
    resources: resources.map((r) =>
      r.target.kind === 'Job' ? { ...r, target: { ...r.target, maxAgeMinutes: minutes } } : r,
    ),
    environments,
    monitors,
  })
  const { store, project, config, ctx, act } = s
  const probes = new Probes()
  const scheduler = new Monitors(store, config, probes)
  const advance = (ms = 100) => {
    s.tick(ms)
    clock += ms
  }
  const sample = async () => {
    advance(30000)
    scheduler.tick()
    await scheduler.drain()
  }
  const inspect = () =>
    Promise.all(resources.map(({ id }) => probes.run(ctx('operator'), config, id)))
  const view = (id: string) => monitorView(store, project, id)!
  const close = () => act({ type: 'release.close', evidence: 'Verified' })
  act(plan)
  s.dispatch()
  const attempt = s.latest().attempts[0]!.id
  const dispatched = clock
  advance(10000)
  act({ type: 'release.receipt', attempt, success: true, evidence: 'Applied' })
  advance()
  return { ...s, advance, sample, inspect, view, close, dispatched, attempt }
}

test('an old Job cannot prove a new dispatch even with a fresh successful post-receipt probe', async (t) => {
  const s = run(t)
  api(t, (target) => bodyFor(target, s.dispatched + 5000))
  assert.ok((await s.inspect()).every((r) => r.status === 'healthy'))
  assert.throws(s.close, /本次下发后启动的 Job/)
})

test('Job expiry is re-evaluated at release, in metrics and during scheduled checks', async (t) => {
  const s = run(t, 1)
  const completed = s.dispatched + 5000
  api(t, (target) =>
    bodyFor(target, completed, {
      status: target.kind === 'Job' ? { startTime: new Date(completed - 3000).toISOString() } : {},
    }),
  )
  await s.inspect()
  s.advance(completed + 60000 - Date.now())
  assert.deepEqual(observationBlocks(s.store, s.project, s.read()), [])
  s.advance(1)
  assert.deepEqual(healthChecks(s.store, s.project), ['healthy', 'healthy', 'stale', 'healthy'])
  assert.equal(previewRuntime(s.ctx(), s.read())?.summary.checks[2]?.stale, true)
  assert.throws(s.close, /上次完成已超过 1 分钟/)
  await s.sample()
  assert.equal(s.view('job').samples.at(-1)?.status, 'unhealthy')
  assert.equal((await s.inspect())[2]?.status, 'unhealthy')
  assert.throws(s.close, /健康结果/)
})

test('manual evidence must follow recovery, respect identity changes and freeze only safe Kubernetes aggregates', async (t) => {
  const s = run(t)
  const { store, project, inspect, sample, view, close } = s
  const completed = s.dispatched + 5000
  let down = false
  api(t, (target) => {
    if (down) {
      switch (target.kind) {
        case 'StatefulSet':
          return bodyFor(target, completed, { status: { readyReplicas: 1 } })
        case 'DaemonSet':
          return bodyFor(target, completed, { status: { observedGeneration: 4 } })
        case 'Job':
          return null
        case 'PersistentVolumeClaim':
          return bodyFor(target, completed, { status: { phase: 'Lost' } })
      }
    }
    return bodyFor(target, completed, {
      status: target.kind === 'Job' ? { startTime: new Date(completed - 3000).toISOString() } : {},
    })
  })
  await sample()
  assert.equal(store.count('ONE', 'probe'), 0)
  assert.throws(close, /健康结果/)
  down = true
  await sample()
  assert.equal(store.count('ONE', 'incident'), 0)
  assert.deepEqual(
    (await inspect()).map((x) => x.status),
    ['unhealthy', 'unknown', 'unknown', 'unhealthy'],
  )
  await sample()
  assert.equal(store.count('ONE', 'incident'), 4)
  for (const { id } of resources) {
    const incident = store.get('ONE', 'incident', view(id).incident!)
    assert.equal(incident.requirement, s.id)
    assert.equal(incident.resource, id)
    assert.equal(incident.status, 'open')
  }
  down = false
  await sample()
  assert.ok((await inspect()).every((x) => x.status === 'healthy'))
  assert.throws(close, /未解决/)
  await sample()
  for (const { id } of resources) assert.equal(view(id).incident, undefined)
  assert.throws(close, /恢复后重新检查/)
  s.advance()
  await inspect()
  const binding = project.resources[0]!
  assert.ok(binding.type === 'kubeobject')
  const old = binding.target.uid
  binding.target.uid = '493c9db5-6231-4c3c-a559-589564a40870'
  assert.equal(healthChecks(store, project)[0], 'unchecked')
  assert.throws(close, /已变更/)
  binding.target.uid = old
  s.advance(600001)
  assert.throws(close, /健康结果/)
  const latest = await inspect()
  close()
  const { snapshot } = readEvidence(s.ctx('viewer'), s.id)
  assert.equal(snapshot.recoveries.length, 4)
  assert.equal(snapshot.observations.length, 4)
  for (const [i, row] of snapshot.observations.entries()) {
    assert.equal(row.id, latest[i]?.id)
    assert.equal(row.attempt, s.attempt)
    assert.deepEqual(row.kubeObject, {
      resourceRevision: resourceRevision(project.resources[i]!),
      proof: latest[i]?.kubeObject,
    })
  }
  const bad = structuredClone(snapshot)
  Object.assign(bad.observations[0]!.kubeObject!.proof, { uid: old })
  assert.equal(deliverySnapshot.safeParse(bad).success, false)
  assert.doesNotMatch(
    JSON.stringify([
      snapshot,
      store.history('ONE'),
      store.list('ONE', 'probe'),
      store.list('ONE', 'incident'),
      resources.map((r) => view(r.id)),
    ]),
    privateValues,
  )
})
