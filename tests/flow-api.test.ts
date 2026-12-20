import { acceptingProbe } from './release-fixture.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture, loopback, scenario, testKey, type WithoutRef } from './fixtures.ts'
import { verifyRequest } from '../packages/plugin-sdk/src/events.ts'
import { Pipelines, releaseCommand } from '../apps/server/releases.ts'
import { createServer } from '../apps/server/server.ts'
import { Probes } from '../apps/server/probes.ts'
import { flowReport } from '../packages/contracts/flow-schema.ts'
import type { ReleaseCommand } from '../packages/contracts/commands.ts'
import type { Permission } from '../packages/contracts/model.ts'

const origin = 'https://workspace.example'
const path = '/api/projects/ONE/flow'
const headers = (role: string) => ({
  host: 'workspace.example',
  authorization: 'Bearer ' + testKey('USER_' + role),
})

test('project flow enforces role, request scope, page revision, and a bounded read-only member endpoint', async (t) => {
  const { store, config } = fixture(t)
  const app = await createServer({ store, config, origin })
  t.after(() => app.close())
  const read = (q = '', role = 'PRODUCT') => app.inject({ url: path + q, headers: headers(role) })
  assert.equal(
    (await app.inject({ url: path, headers: { host: 'workspace.example' } })).statusCode,
    401,
  )
  for (const role of ['VIEWER', 'OPERATOR', 'DEVELOPER', 'REVIEWER'])
    assert.equal((await read('', role)).statusCode, 403)
  for (const params of [
    '?days=0',
    '?days=7&days=30',
    '?scope=unknown',
    '?stage=review',
    '?offset=20',
    '?offset=-1',
    '?limit=200',
    '?project=OTHER',
    '?captured=2028-01-01',
    '?scope=blocked&stage=done',
  ]) {
    assert.equal((await read(params)).statusCode, 400, params)
  }
  const current = await read()
  assert.equal(current.statusCode, 200)
  assert.equal(current.headers['cache-control'], 'no-store')
  const data = flowReport.parse(current.json())
  assert.equal(data.project, 'ONE')
  assert.equal(data.demo, false)
  assert.equal(data.days, 30)
  assert.deepEqual(data.page, { scope: 'delivery', total: 0, items: [], offset: 0 })
  assert.equal((await read('?days=7&revision=' + data.revision)).statusCode, 409)
  assert.equal((await read('?days=90&scope=active', 'ADMIN')).statusCode, 200)
  assert.equal(store.history('ONE').length, 0)
  let limited = false
  for (let i = 0; i < 31 && !limited; i++) limited = (await read()).statusCode === 429
  assert.equal(limited, true)
})

test('real non-production closure contributes a requirement duration but no production receipt', async (t) => {
  const url = await loopback(t, (_req, res) => res.writeHead(200).end())
  const started = Date.parse('2029-02-01T22:11:20.300Z')
  let now = started
  const { advance, ctx, id, store, read, config } = scenario(
    t,
    {
      resources: [
        {
          id: 'probe',
          type: 'http',
          url,
          owner: 'operator',
          name: 'private service',
          environment: 'stage',
        },
      ],
    },
    () => new Date(now).toISOString(),
  )
  const server = await createServer({ store, config, origin })
  t.after(() => server.close())
  const report = async (q = '') => server.inject({ url: path + q, headers: headers('PRODUCT') })
  const before = flowReport.parse((await report('?scope=backlog')).json())
  assert.equal(before.page.items[0]?.id, id)
  now += 86400000
  advance('release')
  const release = (command: WithoutRef<ReleaseCommand>, role: Permission = 'operator') =>
    store.atomic(() => releaseCommand(ctx(role), { id, version: read().version, ...command }))
  release({
    type: 'release.plan',
    environment: 'stage',
    artifact: 'orders:v2',
    fallback: 'orders:v1',
    strategy: 'private plan',
  })
  release({ type: 'release.decide', outcome: 'approve', reason: 'verified' }, 'reviewer')
  release({ type: 'release.dispatch' })
  const attempt = read().releases[0]!.attempts[0]!
  release({
    type: 'release.receipt',
    attempt: attempt.id,
    success: true,
    evidence: 'private receipt',
  })
  now += 3000
  await new Probes().run(ctx('operator'), config, 'probe')
  release({ type: 'release.close', evidence: 'private closure' })
  const replay = await report('?scope=backlog&revision=' + before.revision)
  assert.equal(replay.statusCode, 409)
  const response = await report()
  const result = flowReport.parse(response.json())
  assert.equal(result.delivery.total, 1)
  assert.equal(result.delivery.medianMs, now - started)
  assert.equal(result.page.items[0]!.id, id)
  assert.equal(
    result.stages.reduce((sum, r) => sum + r.backlog, 0),
    0,
  )
  assert.deepEqual(result.deploy, { succeeded: 0, failed: 0, unconfirmed: 0 })
  assert.doesNotMatch(
    response.body,
    /secret|private|orders|订单|https?:|operator|product|reviewer|evidence/i,
  )
  assert.ok(response.rawPayload.length < 16384)
})

test('authenticated receipts, duplicates, and a completed rollback retain distinct production records', async (t) => {
  const received: string[] = []
  const url = await loopback(t, async (req, res) => {
    const parts = []
    for await (const part of req) parts.push(part)
    const bytes = Buffer.concat(parts)
    if (
      !verifyRequest(
        bytes,
        String(req.headers['x-vibeone-timestamp']),
        String(req.headers['x-vibeone-signature']),
        testKey('FLOW_SIGN'),
      )
    ) {
      res.writeHead(401).end()
      return
    }
    received.push(JSON.parse(bytes.toString()).id)
    res.writeHead(202).end()
  })
  const { store, config, advance, id, ctx, read } = scenario(t, {
    resources: [acceptingProbe(url + '/ready')],
    environments: [
      {
        id: 'stage',
        name: 'Live',
        production: true,
        checks: ['probe'],
        delivery: 'webhook',
        url,
        signingKey: 'FLOW_SIGN',
        receiptKey: 'FLOW_RECEIPT',
      },
    ],
  })
  const app = await createServer({ config, store, origin, background: false })
  t.after(() => app.close())
  const report = async (scope: string) =>
    flowReport.parse(
      (await app.inject({ url: path + '?scope=' + scope, headers: headers('PRODUCT') })).json(),
    )
  const pipelines = new Pipelines(config, store)
  advance('release')
  const act = (c: WithoutRef<ReleaseCommand>, role: Permission = 'operator') =>
    store.atomic(() => releaseCommand(ctx(role), { id, version: read().version, ...c }))
  act({
    type: 'release.plan',
    environment: 'stage',
    artifact: 'build:v2',
    fallback: 'build:v1',
    strategy: 'private strategy',
  })
  for (const action of ['deploy', 'rollback'] as const) {
    if (action === 'rollback') act({ type: 'release.rollback', reason: 'private reason' })
    act({ type: 'release.decide', outcome: 'approve', reason: 'checked' }, 'reviewer')
    act({ type: 'release.dispatch' })
    await pipelines.drain()
    const attempt = read().releases[0]!.attempts.at(-1)!
    assert.equal(received.at(-1), attempt.id)
    assert.equal((await report(action))[action].unconfirmed, 1)
    const receipt = (token: string) =>
      app.inject({
        method: 'POST',
        url: '/api/hooks/ONE/receipts/stage',
        headers: { host: 'workspace.example', authorization: 'Bearer ' + testKey(token) },
        payload: {
          requirement: id,
          attempt: attempt.id,
          success: true,
          evidence: 'private details',
          artifact: action === 'deploy' ? 'build:v2' : 'build:v1',
        },
      })
    assert.equal((await receipt('FLOW_SIGN')).statusCode, 401)
    assert.equal((await receipt('FLOW_RECEIPT')).statusCode, 200)
    assert.equal((await receipt('FLOW_RECEIPT')).json().duplicate, true)
    const confirmed = await report(action)
    assert.deepEqual(confirmed[action], { succeeded: 1, failed: 0, unconfirmed: 0 })
    const item = confirmed.page.items[0]!
    assert.ok('attempt' in item)
    assert.equal(item.attempt, attempt.id)
  }
  const final = await report('deploy')
  assert.equal(received.length, 2)
  assert.equal(final.deploy.succeeded, 1)
  assert.equal(final.rollback.succeeded, 1)
  assert.equal(final.delivery.total, 0)
  assert.equal(final.stages.find((r) => r.stage === 'development')?.backlog, 1)
})
