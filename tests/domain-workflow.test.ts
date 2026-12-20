import test from 'node:test'
import assert from 'node:assert/strict'
import { Probes, resourceRevision } from '../apps/server/probes.ts'
import { Monitors, monitorView } from '../apps/server/monitor.ts'
import { healthChecks } from '../apps/server/metrics.ts'
import { previewRuntime } from '../apps/server/telemetry.ts'
import { observationBlocks } from '../apps/server/releases.ts'
import { readEvidence } from '../apps/server/evidence.ts'
import { deliverySnapshot } from '../packages/contracts/evidence.ts'
import { certificateServer } from './domain-tls-fixture.ts'
import { dnsServer } from './domain-dns-fixture.ts'
import { readyRelease } from './release-fixture.ts'
import { quality, artifact } from './build-fixture.ts'

const base = { host: 'orders.example', environment: 'stage', owner: 'Operations' }
const resources = [
  { ...base, id: 'cert', name: 'Certificate', type: 'tls', minDays: 30 },
  {
    ...base,
    id: 'records',
    name: 'Addresses',
    type: 'dns',
    record: 'A',
    expected: ['192.0.2.1', '192.0.2.2'],
  },
]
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
    checks: ['cert', 'records'],
  },
]
const plan = {
  type: 'release.plan',
  environment: 'stage',
  artifact,
  fallback: 'orders:v1',
  strategy: 'Check edge',
} as const

test('domain monitors recover independently and a release needs new healthy evidence while the certificate still has margin', async (t) => {
  const gateway = await certificateServer(t)
  const dns = await dnsServer(t)
  const threshold = gateway.expires - 30 * 86400000
  let clock = threshold - 240_000
  t.mock.method(Date, 'now', () => clock)
  const s = readyRelease(t, { quality, resources, environments, monitors })
  const { store, project, config, ctx, act } = s
  const probes = new Probes()
  const scheduler = new Monitors(store, config, probes)
  const advance = (ms = 100) => {
    s.tick(ms)
    clock += ms
  }
  const check = (id: string) => probes.run(ctx('operator'), config, id)
  const sample = async () => {
    advance(30_000)
    scheduler.tick()
    await scheduler.drain()
  }
  const view = (id: string) => monitorView(store, project, id)!
  const close = () => act({ type: 'release.close', evidence: 'Verified' })
  await assert.rejects(probes.run(ctx('viewer'), config, 'cert'), /权限/)
  await assert.rejects(check('other.example'), /尚未配置/)
  await assert.rejects(
    probes.run(ctx('operator'), config, 'cert', { id: s.id, version: s.read().version }),
    /不是部署目标/,
  )
  assert.equal(gateway.options.length, 0)
  assert.equal(dns.calls.length, 0)
  await check('cert')
  await check('records')
  act(plan)
  s.dispatch()
  const attempt = s.latest().attempts.at(-1)!.id
  advance()
  act({ type: 'release.receipt', attempt, success: true, evidence: 'Applied' })
  await sample()
  assert.equal(view('cert').samples[0]?.status, 'healthy')
  assert.match(view('records').summary!, /2 条记录与预期一致/)
  assert.equal(store.count('ONE', 'probe'), 2)
  assert.throws(close, /健康结果/)

  gateway.present('expired')
  dns.reply('changed')
  assert.equal((await check('cert')).status, 'unhealthy')
  assert.equal((await check('records')).status, 'unhealthy')
  assert.throws(close, /健康结果/)
  await sample()
  assert.equal(store.count('ONE', 'incident'), 0)
  dns.reply('failure')
  assert.equal((await check('records')).status, 'unknown')
  await sample()
  assert.equal(view('records').samples.at(-1)?.status, 'unknown')
  assert.equal(store.count('ONE', 'incident'), 2)
  for (const { id } of resources) {
    const incident = store.get('ONE', 'incident', view(id).incident!)
    assert.equal(incident.requirement, s.id)
    assert.equal(incident.resource, id)
    assert.equal(incident.status, 'open')
  }
  gateway.present('current')
  dns.reply('approved')
  await sample()
  assert.ok(view('cert').incident)
  assert.equal((await check('cert')).status, 'healthy')
  assert.equal((await check('records')).status, 'healthy')
  assert.throws(close, /未解决/)
  await sample()
  assert.equal(view('records').incident, undefined)
  assert.equal(view('cert').incident, undefined)
  assert.throws(close, /恢复后重新检查/)
  advance()
  await check('cert')
  await check('records')
  const binding = project.resources[0]!
  assert.ok(binding.type === 'tls')
  binding.minDays = 31
  assert.equal(healthChecks(store, project)[0], 'unchecked')
  assert.throws(close, /已变更/)
  binding.minDays = 30
  advance(threshold - clock)
  assert.deepEqual(observationBlocks(store, project, s.read()), [])
  advance(1)
  assert.deepEqual(healthChecks(store, project), ['stale', 'healthy'])
  assert.equal(previewRuntime(ctx(), s.read())?.summary.checks[0]?.stale, true)
  assert.throws(close, /Certificate.*剩余有效期不足 30 天，请续期后重新检查/)
  assert.equal((await check('cert')).status, 'unhealthy')
  gateway.present('renewed')
  advance()
  assert.equal((await check('cert')).status, 'healthy')
  advance(600_001)
  assert.throws(close, /健康结果/)
  const latest = await Promise.all([check('cert'), check('records')])
  close()
  const { snapshot } = readEvidence(ctx('viewer'), s.id)
  assert.equal(snapshot.recoveries.length, 2)
  assert.equal(snapshot.observations.length, 2)
  for (const [i, row] of snapshot.observations.entries()) {
    assert.equal(row.id, latest[i]?.id)
    assert.equal(row.attempt, attempt)
    assert.equal(row.domain?.resourceRevision, resourceRevision(project.resources[i]!))
  }
  const proof = snapshot.observations[0]!.domain!.proof
  assert.ok(proof.type === 'tls' && proof.minDays === 30 && proof.remainingDays >= 30)
  assert.ok(Date.parse(proof.expiresAt) > threshold)
  assert.deepEqual(snapshot.observations[1]!.domain!.proof, {
    type: 'dns',
    matched: 2,
    record: 'A',
  })
  const bad = structuredClone(snapshot)
  Object.assign(bad.observations[0]!.domain!.proof, { host: 'orders.example' })
  assert.equal(deliverySnapshot.safeParse(bad).success, false)
  assert.doesNotMatch(
    JSON.stringify([
      snapshot,
      store.history('ONE'),
      store.list('ONE', 'probe'),
      store.list('ONE', 'incident'),
      view('cert'),
      view('records'),
    ]),
    /orders\.example|192\.0\.2\.|Isolated|BEGIN CERTIFICATE|127\.0\.0\.1/,
  )
})
