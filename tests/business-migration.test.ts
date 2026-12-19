import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { flow } from '../apps/server/flow.ts'
import { Pipelines, confirm, observationBlocks } from '../apps/server/releases.ts'
import { targetRevision } from '../apps/server/promotions.ts'
import { Probes } from '../apps/server/probes.ts'
import { readEvidence } from '../apps/server/evidence.ts'
import { deliverySnapshot } from '../packages/contracts/evidence.ts'
import { quality, artifact } from './build-fixture.ts'
import { loopback } from './fixtures.ts'
import { readyRelease, approve, acceptingProbe } from './release-fixture.ts'

const plan = {
  type: 'release.plan',
  environment: 'stage',
  artifact,
  fallback: 'orders:old',
  strategy: 'Blue green',
} as const
const dispatch = { type: 'release.dispatch' } as const
const close = { type: 'release.close', evidence: 'Verified' } as const
const rework = { type: 'release.rework', reason: 'Upgrade the existing HTTP check' } as const
const target = (url: string) => ({
  id: 'stage',
  name: 'Production',
  production: true,
  checks: ['probe'],
  delivery: 'webhook',
  url: url + '/deploy',
  signingKey: 'SIGN',
  receiptKey: 'RECEIPT',
})

async function scenario(t: TestContext) {
  const calls: string[] = []
  const url = await loopback(t, (req, res) => {
    if (req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/plain' }).end('ok')
      return
    }
    calls.push(String(req.url))
    req.resume()
    res.writeHead(202).end()
  })
  const s = readyRelease(t, {
    quality,
    resources: [acceptingProbe(url + '/ready')],
    environments: [target(url)],
  })
  const { project, store } = s
  const pipelines = new Pipelines(s.config, store)
  const probe = () => new Probes().run(s.ctx('operator'), s.config, 'probe')
  const attempt = () => s.latest().attempts.at(-1)!
  const receipt = (success = true) =>
    confirm(store, project, 'stage', {
      requirement: s.id,
      artifact: attempt().action === 'deploy' ? artifact : plan.fallback,
      attempt: attempt().id,
      success,
      evidence: 'Receipt',
    })
  const resource = project.resources[0]!
  assert.ok(resource.type === 'http')
  const saved = resource.acceptance!
  // Reconstruct a pre-upgrade plan and its original fingerprint, never migrate the target.
  function legacy(sending = false) {
    if (resource.type !== 'http') throw Error()
    delete resource.acceptance
    const item = s.read()
    const prior = item.releases.at(-1)
    if (!prior) return
    prior.targetRevision = targetRevision(project, project.environments[0]!)
    if (sending) {
      const queued = prior.attempts.at(-1)!
      queued.state = 'sending'
      queued.dispatchedAt = queued.at
    }
    store.atomic(() => store.save('ONE', 'requirement', item))
  }
  const upgrade = () => {
    if (resource.type === 'http') resource.acceptance = saved
  }
  return { ...s, calls, pipelines, attempt, probe, receipt, legacy, upgrade, url }
}

test('legacy production and incomplete promotion routes block new applications without breaking reads', async (t) => {
  const s = await scenario(t)
  s.legacy()
  assert.throws(() => s.act(plan), /独立业务检查/)
  assert.equal((await s.probe()).status, 'healthy')
  assert.throws(() => s.act(plan), /独立业务检查/)
  const path = readyRelease(t, {
    quality,
    promotionPath: ['preview', 'stage'],
    resources: [
      { ...acceptingProbe(s.url + '/ready'), acceptance: undefined },
      acceptingProbe(s.url + '/ready', 'preview', 'preview-probe'),
    ],
    environments: [
      {
        id: 'preview',
        name: 'Preview',
        production: false,
        checks: ['preview-probe'],
        delivery: 'manual',
      },
      target(s.url),
    ],
  })
  assert.throws(() => path.act({ ...plan, environment: 'preview' }), /stage.*独立业务检查/)
})
test('reviewers can return or reopen legacy requested and approved deployments before any send', async (t) => {
  for (const approved of [false, true]) {
    const s = await scenario(t)
    s.act(plan)
    if (approved) s.act(approve, 'reviewer')
    s.legacy()
    if (approved) assert.throws(() => s.act(dispatch), /独立业务检查/)
    else {
      assert.throws(() => s.act(approve, 'reviewer'), /独立业务检查/)
      s.act({ ...approve, outcome: 'return' }, 'reviewer')
    }
    assert.throws(() => s.act(rework, 'operator'))
    s.act(rework, 'reviewer')
    assert.equal(s.read().stage, 'development')
    assert.equal(s.latest().state, 'rejected')
    await s.pipelines.drain()
    assert.deepEqual(s.calls, [])
  }
})
test('an old unsent deployment is cancelled once without a receipt or production failure, then can deliver normally', async (t) => {
  const s = await scenario(t)
  s.act(plan)
  s.dispatch()
  s.legacy()
  assert.equal(s.attempt().state, 'pending')
  await Promise.all([s.pipelines.drain(), s.pipelines.drain()])
  assert.deepEqual(s.calls, [])
  assert.equal(s.latest().state, 'rejected')
  const cancelled = s.attempt()
  assert.equal(cancelled.state, 'cancelled')
  assert.ok(cancelled.cancelledAt)
  assert.equal(cancelled.receivedBy, undefined)
  assert.equal(cancelled.receivedAt, undefined)
  assert.equal(cancelled.dispatchedAt, undefined)
  assert.throws(() => s.receipt(), /未在等待/)
  assert.equal(s.store.history('ONE').filter((e) => e.type === 'release.cancelled').length, 1)
  const report = () => flow(s.ctx('product'), { scope: 'deploy' }, false)
  assert.deepEqual(report().deploy, { succeeded: 0, failed: 0, unconfirmed: 0 })
  s.upgrade()
  s.act(plan)
  s.dispatch()
  await s.pipelines.drain()
  assert.equal(s.calls.length, 1)
  s.receipt()
  s.tick()
  await s.probe()
  s.act(close)
  const { snapshot } = readEvidence(s.ctx('viewer'), s.id)
  assert.equal(snapshot.releases[0]?.attempts[0]?.state, 'cancelled')
  assert.equal(snapshot.observations[0]?.business?.proof.kind, 'text')
  assert.equal(report().deploy.succeeded, 1)
  const fake = structuredClone(snapshot)
  Object.assign(fake.releases[0]!.attempts[0]!, {
    receivedAt: cancelled.cancelledAt,
    receivedBy: 'pipeline',
  })
  assert.equal(deliverySnapshot.safeParse(fake).success, false)
})
test('possibly sent, failed and accepted legacy deliveries retain authenticated receipts and an independently reviewed rollback', async (t) => {
  for (const success of [true, false]) {
    const s = await scenario(t)
    s.act(plan)
    s.dispatch()
    s.legacy(true)
    s.tick(31000)
    await s.pipelines.drain()
    assert.equal(s.attempt().state, 'uncertain')
    assert.deepEqual(s.calls, [])
    s.receipt(success)
    assert.equal(s.receipt(success).id, s.id)
    if (success) {
      s.tick()
      await s.probe()
      assert.match(observationBlocks(s.store, s.project, s.read()).join(' '), /独立业务检查/)
      assert.throws(() => s.act(close), /独立业务检查/)
    }
    s.act({ type: 'release.rollback', reason: 'Recover prior target' })
    assert.throws(() => s.act(approve, 'operator'))
    s.dispatch()
    await s.pipelines.drain()
    assert.deepEqual(s.calls, ['/deploy'])
    assert.equal(s.attempt().action, 'rollback')
    s.receipt()
    assert.equal(s.latest().state, 'rolledBack')
    assert.equal(s.read().stage, 'development')
  }
})
