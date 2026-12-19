import { test, type TestContext } from 'node:test'
import type { RuntimeVersion } from '../packages/contracts/runtime.ts'
import assert from 'node:assert/strict'
import { fixture, loopback, testKey } from './fixtures.ts'
import { readyRelease, approve } from './release-fixture.ts'
import { quality, artifact } from './build-fixture.ts'
import { host, priorDigest, nextDigest } from './runtime-fixture.ts'
import { Probes } from '../apps/server/probes.ts'
import { confirm, Pipelines } from '../apps/server/releases.ts'
import { readEvidence } from '../apps/server/evidence.ts'
import { readDeployment, type Deployment } from '../packages/plugin-sdk/src/index.ts'
import { asArtifact } from '../packages/contracts/images.ts'
const target = { ...host, kind: 'traefik' as const, scope: 'orders.internal /api/' }
const baseline = { digest: priorDigest, traffic: [{ pool: 'blue', weight: 100 }] }
const selected = {
  digest: nextDigest,
  traffic: [
    { pool: 'blue', weight: 80 },
    { pool: 'green', weight: 20 },
  ],
}
const plan = {
  type: 'release.plan',
  artifact,
  fallback: asArtifact(priorDigest, target),
  environment: 'live',
  strategy: 'Canary',
} as const
function policy(url: string) {
  const base = { owner: 'ops', environment: 'live' }
  const binding = {
    ...base,
    type: 'runtime',
    target,
    bearer: 'RUNTIME_READ',
    id: 'gateway',
    name: 'Orders',
    url: url + '/status',
  }
  const probe = {
    ...base,
    type: 'http',
    id: 'business',
    name: 'Checkout',
    url: url + '/ready',
    acceptance: { kind: 'text', expected: 'ok' },
  }
  const env = {
    id: 'live',
    name: 'Live',
    delivery: 'webhook',
    url: url + '/deploy',
    production: true,
    checks: ['gateway', 'business'],
    signingKey: 'SIGN',
    receiptKey: 'RECEIPT',
  }
  return { quality, resources: [binding, probe], environments: [env] }
}
test('runtime targets require an isolated key, matching CI policy and a distinct business check', (t) => {
  const options = policy('https://service.example')
  const [managed, business] = options.resources,
    [env] = options.environments
  const load = (patch: Record<string, unknown>) => fixture(t, { ...options, ...patch })
  load({})
  for (const patch of [
    { quality: undefined },
    { quality: { ...quality, package: 'other' } },
    { resources: [{ ...managed, bearer: 'SIGN' }, business] },
    { resources: [{ ...managed, url: env!.url }, business] },
    {
      resources: [{ ...managed, url: 'https://service.example/status?candidate=latest' }, business],
    },
    { resources: [managed, { ...business, url: managed!.url }] },
    {
      resources: [...options.resources, { ...managed, id: 'extra' }],
      environments: [{ ...env, checks: [...env!.checks, 'extra'] }],
    },
    { environments: [{ ...env, checks: ['gateway'] }] },
    { environments: [{ ...env, checks: ['business'] }] },
  ])
    assert.throws(() => load(patch))
})
async function verifyTraffic(t: TestContext, baseline: RuntimeVersion, selected: RuntimeVersion) {
  const received: Deployment[] = []
  let current = baseline,
    mode = 'normal',
    business = false
  const url = await loopback(t, async (req, res) => {
    if (req.url === '/deploy') {
      const chunks: Buffer[] = []
      for await (const part of req) chunks.push(part)
      received.push(
        readDeployment(Buffer.concat(chunks), req.headers, {
          project: 'ONE',
          environment: 'live',
          signingKey: testKey('SIGN'),
          runtime: target,
        }),
      )
      res.writeHead(202).end()
      return
    }
    if (req.url === '/ready') {
      assert.equal(req.headers.authorization, undefined)
      res.writeHead(business ? 200 : 503, { 'content-type': 'text/plain' }).end('ok')
      return
    }
    const candidate = new URL(req.url!, 'http://example.org').searchParams.get('candidate')
    if (candidate) assert.equal(candidate, nextDigest)
    assert.equal(req.headers.authorization, 'Bearer ' + testKey('RUNTIME_READ'))
    if (mode === 'down' || mode === 'timeout') {
      res.writeHead(mode === 'timeout' ? 504 : 503).end('private-error')
      return
    }
    res.end(
      JSON.stringify({
        target: mode === 'profile' ? { ...target, profile: priorDigest } : target,
        current,
        healthy: mode !== 'ill',
        candidate: candidate
          ? mode === 'wrong'
            ? { ...selected, digest: 'sha256:' + 'd'.repeat(64) }
            : selected
          : undefined,
      }),
    )
  })
  const s = readyRelease(t, policy(url))
  const probes = new Probes(),
    ref = { id: s.id, version: s.read().version }
  const run = (id = 'gateway', preview = false) => {
    s.tick()
    return probes.run(s.ctx('operator'), s.config, id, preview ? ref : undefined)
  }
  await assert.rejects(probes.run(s.ctx('viewer'), s.config, 'gateway', ref))
  await assert.rejects(probes.run(s.ctx('reviewer'), s.config, 'gateway', ref))
  await assert.rejects(run('business', true))
  assert.throws(() => s.act(plan), /重新核验/)
  for (mode of ['down', 'ill', 'profile', 'wrong', 'timeout']) {
    const failed = await run('gateway', true)
    assert.notEqual(failed.status, 'healthy')
    if (mode === 'timeout') {
      assert.equal(failed.status, 'unknown')
      assert.equal(failed.runtime, undefined)
      assert.match(failed.summary, /网关核验超时.*2\.5 秒/)
    }
    assert.throws(() => s.act({ ...plan, preview: failed.id }), /重新核验/)
  }
  mode = 'normal'
  const old = await run('gateway', true)
  s.tick(600001)
  assert.throws(() => s.act({ ...plan, preview: old.id }), /重新核验/)
  const preview = await run('gateway', true)
  assert.equal(preview.status, 'healthy')
  const checked = { ...plan, preview: preview.id }
  assert.throws(() => s.act(checked, 'developer'), /重新核验/)
  assert.throws(() => s.act({ ...checked, fallback: artifact.replace('cc', 'ac') }), /预检/)
  s.act(checked)
  assert.deepEqual(s.latest().change, { current: baseline, candidate: selected })
  const resource = s.project.resources[0]!
  assert.ok(resource.type === 'runtime')
  resource.target.name = 'stale'
  assert.throws(() => s.act(approve, 'reviewer'), /已变更/)
  resource.target.name = 'orders'
  s.dispatch()
  await new Pipelines(s.config, s.store).drain()
  const attempt = s.latest().attempts[0]!
  assert.deepEqual(received[0]?.runtime, target)
  assert.equal(received[0]?.fallback, plan.fallback)
  confirm(s.store, s.project, 'live', {
    requirement: s.id,
    artifact,
    attempt: attempt.id,
    success: true,
    evidence: 'Gateway reloaded',
  })
  const finish = () => s.act({ type: 'release.close', evidence: 'Verified' })
  assert.throws(finish, /健康/)
  assert.equal((await run()).status, 'unhealthy')
  assert.equal((await run('business')).status, 'unhealthy')
  business = true
  await run('business')
  current = { ...baseline, digest: selected.digest }
  await run()
  assert.throws(finish, /健康/)
  if (selected.stripPrefixes) {
    current = { ...selected, stripPrefixes: undefined }
    await run()
    assert.throws(finish, /健康/)
  }
  current = selected
  assert.equal((await run()).status, 'healthy')
  finish()
  const { snapshot } = readEvidence(s.ctx(), s.id)
  assert.equal(snapshot.observations[0]?.runtime?.digest, nextDigest)
  assert.equal(snapshot.releases[0]?.runtime?.profile, target.profile)
  assert.equal(snapshot.releases[0]?.runtime?.kind, 'traefik')
  assert.doesNotMatch(JSON.stringify(snapshot), /orders\.internal|blue|green|stripPrefixes|\/api\//)
  assert.doesNotMatch(
    JSON.stringify([s.store.history('ONE'), s.store.list('ONE', 'probe')]),
    /private-error|RUNTIME_READ/,
  )
}
test('runtime plan requires fresh server-side preview and confirms actual version, route split and business check before closure', (t) =>
  verifyTraffic(t, baseline, selected))
test('an unchanged digest with different traffic on a nested route blocks delivery until the full approved table is measured', (t) => {
  const nested = (version: typeof baseline) => ({
    digest: version.digest,
    routes: [
      { prefix: '/api/', traffic: baseline.traffic },
      { prefix: '/api/checkout/', traffic: version.traffic },
    ],
  })
  return verifyTraffic(t, nested(baseline), nested(selected))
})

test('same weights and digest with different forwarding cannot close a gateway release', async (t) => {
  const single = (version: typeof baseline) => ({ ...version, stripPrefixes: ['/api/'] })
  await verifyTraffic(t, single(baseline), single(selected))
})
test('the entire forwarding policy is verified before closing a mixed gateway release', (t) => {
  const nested = (version: typeof baseline) => ({
    digest: version.digest,
    stripPrefixes: ['/api/'],
    routes: [
      { prefix: '/api/', traffic: version.traffic },
      { prefix: '/api/checkout/', traffic: baseline.traffic },
    ],
  })
  return verifyTraffic(t, nested(baseline), nested(selected))
})
