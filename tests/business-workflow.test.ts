import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from '../apps/server/server.ts'
import { readEvidence } from '../apps/server/evidence.ts'
import { digest } from '../apps/server/config.ts'
import { Probes, resourceRevision } from '../apps/server/probes.ts'
import { Monitors, monitorView } from '../apps/server/monitor.ts'
import { deliverySnapshot } from '../packages/contracts/evidence.ts'
import { quality, artifact } from './build-fixture.ts'
import { readyRelease } from './release-fixture.ts'
import { fixture, testKey, loopback } from './fixtures.ts'

const acceptance = { kind: 'json', pointer: '/service/secretField', expected: 'PRIVATE_OK' }
const source = (url: string) => ({
  id: 'probe',
  name: 'Order service',
  environment: 'stage',
  owner: 'Ops',
  type: 'http',
  url,
  bearer: 'PRIVATE_KEY',
  acceptance,
})
const sensitive = /PRIVATE_OK|secretField|PRIVATE_KEY|test-only|127\.0\.0\.1|private-|internal-url/
test('upgrading legacy HTTP is explicit and preserves the old resource digest until edited', async (t) => {
  const { project } = fixture(t)
  assert.equal(
    resourceRevision(project.resources[0]!),
    digest(
      JSON.stringify({
        id: 'probe',
        name: 'API',
        environment: 'stage',
        owner: 'Ops',
        url: 'https://api.example.org/ready',
        type: 'http',
      }),
    ),
  )
  const resource = source('https://ops.example/deploy')
  const environments = [
    {
      id: 'stage',
      name: 'Testing',
      production: true,
      delivery: 'webhook',
      url: 'https://ops.example/deploy/',
      checks: ['probe'],
      signingKey: 'DEPLOY_KEY',
      receiptKey: 'RECEIPT_KEY',
    },
  ]
  assert.throws(() => fixture(t, { resources: [resource], environments }), /independent/)
  assert.throws(() =>
    fixture(t, { resources: [source('https://app.example/ready?token=private')] }),
  )
  assert.throws(() =>
    fixture(t, {
      resources: [
        {
          ...source('https://app.example/ready'),
          acceptance: { ...acceptance, command: 'private' },
        },
      ],
    }),
  )
  const base = await loopback(t, (_, res) => res.end('DOWN'))
  const s = fixture(t, { resources: [{ ...resource, url: base, acceptance: undefined }] })
  const probe = await new Probes().scheduled(s.config, 'ONE', s.project.resources[0]!)
  assert.equal(probe?.status, 'healthy')
  assert.equal(probe?.summary, 'HTTP 200')
})
test('manual business checks authenticate, refuse overrides and expose only the method and proof', async (t) => {
  let count = 0
  const url = await loopback(t, (req, res) => {
    assert.equal(req.url, '/internal-url')
    assert.equal(req.headers.authorization, 'Bearer ' + testKey('PRIVATE_KEY'))
    count++
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ service: { secretField: 'PRIVATE_OK' }, detail: 'private-body' }))
  })
  const { config, store } = fixture(t, { resources: [source(url + '/internal-url')] })
  const app = await createServer({ config, store, origin: 'https://work.example' })
  t.after(() => app.close())
  const headers = (role = 'OPERATOR') => ({
    host: 'work.example',
    authorization: 'Bearer ' + testKey('USER_' + role),
  })
  const base = '/api/projects/ONE'
  const check = (payload: object = {}, path = '', role?: string) =>
    app.inject({
      method: 'POST',
      url: base + '/probes/probe' + path,
      payload,
      headers: headers(role),
    })
  assert.equal((await check({}, '', 'VIEWER')).statusCode, 403)
  assert.equal((await check({}, '?expected=UP')).statusCode, 400)
  for (const payload of [
    { url },
    { method: 'POST' },
    { bearer: 'private-' },
    { acceptance },
    { expected: 'private-' },
  ])
    assert.equal((await check(payload)).statusCode, 400)
  assert.equal(count, 0)
  const read = await check()
  assert.equal(read.statusCode, 200)
  assert.equal(count, 1)
  assert.deepEqual(read.json().business, { kind: 'json', status: 200 })
  const workspace = await app.inject({ url: base + '/workspace', headers: headers('VIEWER') })
  assert.equal(workspace.json().resources[0].business, 'json')
  assert.doesNotMatch(read.body + workspace.body, sensitive)
})
test('scheduled failure and recovery require fresh attempt-bound manual business evidence', async (t) => {
  let status = 'PRIVATE_OK'
  const url = await loopback(t, (_, res) => {
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ service: { secretField: status }, detail: 'private-body' }))
  })
  const s = readyRelease(t, {
    quality,
    resources: [source(url)],
    monitors: [{ id: 'probe', interval: 30, failures: 2, recoveries: 2, severity: 'warning' }],
  })
  const { store, config, act, project } = s
  const probes = new Probes()
  const check = () => probes.run(s.ctx('operator'), config, 'probe')
  const monitors = new Monitors(store, config, probes)
  const sample = async () => {
    s.tick(30000)
    monitors.tick()
    await monitors.drain()
  }
  const close = () => act({ type: 'release.close', evidence: 'Verified' })
  act({
    type: 'release.plan',
    environment: 'stage',
    artifact,
    fallback: 'orders:v1',
    strategy: 'Verify orders',
  })
  s.dispatch()
  const attempt = s.latest().attempts[0]!.id
  await check()
  s.tick()
  act({ type: 'release.receipt', attempt, success: true, evidence: 'Applied' })
  await sample()
  assert.throws(close, /健康结果/)
  status = 'DOWN'
  await sample()
  assert.equal((await check()).status, 'unhealthy')
  await sample()
  assert.equal(store.count('ONE', 'incident'), 1)
  status = 'PRIVATE_OK'
  await sample()
  await check()
  assert.throws(close, /未解决/)
  await sample()
  assert.throws(close, /恢复后重新检查/)
  s.tick()
  const old = await check()
  for (const business of [undefined, { kind: 'text', status: 200 } as const]) {
    store.atomic(() => store.save('ONE', 'probe', { ...old, business }))
    assert.throws(close, /健康结果/)
    old.version++
  }
  s.tick()
  const probe = await check()
  close()
  const { snapshot } = readEvidence(s.ctx('viewer'), s.id)
  assert.equal(snapshot.observations[0]?.attempt, attempt)
  assert.deepEqual(snapshot.observations[0]?.business, {
    resourceRevision: resourceRevision(project.resources[0]!),
    proof: probe.business,
  })
  const invalid = structuredClone(snapshot)
  Object.assign(invalid.observations[0]!.business!.proof, { expected: 'PRIVATE_OK' })
  assert.equal(deliverySnapshot.safeParse(invalid).success, false)
  assert.doesNotMatch(
    JSON.stringify([
      snapshot,
      store.history('ONE'),
      store.list('ONE', 'probe'),
      store.list('ONE', 'incident'),
      monitorView(store, project, 'probe'),
    ]),
    sensitive,
  )
})
