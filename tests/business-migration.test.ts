import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { changeDependency } from '../apps/server/dependencies.ts'
import { dependencyPage } from '../apps/server/dependency-views.ts'
import { triage } from '../apps/server/intake.ts'
import { sampleBrief } from './fixtures.ts'
import { changeWithdrawal, withdrawalLock } from '../apps/server/withdrawal.ts'
import { flow } from '../apps/server/flow.ts'
import { Pipelines, confirm, observationBlocks } from '../apps/server/releases.ts'
import { targetRevision } from '../apps/server/promotions.ts'
import { detail } from '../apps/server/views.ts'
import { command } from '../packages/contracts/commands.ts'
import { digest } from '../apps/server/config.ts'
import { Probes, resourceRevision } from '../apps/server/probes.ts'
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
    delete prior.businessPolicy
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
test('only an audited, never-sent cancellation permits withdrawal after a reviewer returns it', async (t) => {
  const s = await scenario(t)
  s.act(plan)
  s.dispatch()
  s.legacy()
  const ctx = s.ctx('product')
  const ref = () => ({ id: s.id, version: s.read().version })
  const withdraw = () =>
    s.store.atomic(() =>
      changeWithdrawal(ctx, {
        type: 'requirement.withdraw',
        ...ref(),
        iteration: null,
        reason: 'Adjust scope',
      }),
    )
  const lock = () => detail(ctx, s.id).withdrawalLock
  const upstream = s.store.atomic(() =>
    triage(ctx, { type: 'requirement.create', items: [], value: sampleBrief }),
  )
  const add = () =>
    s.store.atomic(() =>
      changeDependency(ctx, {
        type: 'requirement.dependencyAdd',
        ...ref(),
        upstream: { id: upstream.id, version: 1 },
        revision: 0,
        reason: 'Scope changes',
      }),
    )
  const eligible = () => detail(ctx, s.id).dependencyEditable
  const choices = () => dependencyPage(ctx, s.id, { view: 'candidates', offset: 0, q: '' })
  assert.equal(eligible(), false)
  assert.throws(choices, /调整前置/)
  assert.equal(lock(), 'dispatch')
  await s.pipelines.drain()
  assert.equal(lock(), 'release')
  assert.throws(withdraw, /退回开发/)
  assert.throws(() => s.act(rework, 'product'), /权限/)
  s.act(rework, 'reviewer')
  assert.equal(lock(), undefined)
  assert.equal(eligible(), true)
  assert.equal(detail(s.ctx('viewer'), s.id).dependencyEditable, false)
  assert.equal(choices().total, 1)
  const original = s.read()
  withdraw()
  assert.equal(eligible(), false)
  assert.throws(choices, /调整前置/)
  assert.equal(s.read().status, 'withdrawn')
  s.store.atomic(() =>
    changeWithdrawal(ctx, { type: 'requirement.restore', ...ref(), reason: 'Scope confirmed' }),
  )
  assert.deepEqual(s.read(), { ...original, version: original.version + 2 })
  assert.equal(eligible(), true)
  assert.ok(add().id)
  assert.equal(detail(ctx, s.id).dependencies.waiting[0]?.peer.id, upstream.id)
  const cancelled = s.attempt()
  for (const patch of [
    { action: 'rollback' },
    { state: 'uncertain' },
    { dispatchedAt: cancelled.at },
    { receivedBy: cancelled.actor },
    { receivedAt: cancelled.at },
    { unknownField: 'ambiguous' },
    { evidence: '' },
    { cancelledAt: undefined },
    { cancelledAt: 'invalid' },
    { cancelledAt: '1990-01-01T00:00:00.000Z' },
    { cancelledAt: '2099-01-01T00:00:00.000Z' },
    { id: 'fc9a6bd3-82f6-4c41-9571-b8d260a79af9' },
  ]) {
    const item = s.read()
    Object.assign(item.releases[0]!.attempts[0]!, patch)
    assert.equal(withdrawalLock(ctx, item), 'dispatch')
  }
  for (const patch of [
    { delivery: 'manual' },
    { observations: [] },
    { previous: 'failed' },
    { state: 'requested' },
    { attempts: [cancelled, cancelled] },
  ]) {
    const item = s.read()
    Object.assign(item.releases[0]!, patch)
    assert.equal(withdrawalLock(ctx, item), 'dispatch')
  }
  s.store.db
    .prepare("DELETE FROM audit WHERE project='ONE' AND type='release.cancelled' AND requirement=?")
    .run(s.id)
  assert.equal(lock(), 'dispatch')
  assert.throws(withdraw, /下发记录/)
  assert.equal(eligible(), false)
  assert.throws(choices, /调整前置/)
  assert.throws(add, /发布计划/)
  await s.pipelines.drain()
  assert.deepEqual(s.calls, [])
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

async function observing(t: TestContext) {
  const s = await scenario(t)
  s.act(plan)
  s.dispatch()
  await s.pipelines.drain()
  s.legacy()
  s.receipt()
  const review = (role: 'reviewer' | 'operator' | 'viewer' = 'reviewer') =>
    detail(s.ctx(role), s.id).businessReview
  assert.deepEqual(review(), { canApprove: true, configured: false, choices: [] })
  const old = s.project.resources[0]!
  assert.ok(old.type === 'http')
  const extra = { ...old, acceptance: { kind: 'text' as const, expected: 'ok' }, id: 'extra' }
  s.project.resources.push(
    extra,
    { ...extra, id: 'other', environment: 'other' },
    { ...old, id: 'plain' },
  )
  const request = {
    type: 'release.supplement',
    attempt: s.attempt().id,
    resource: extra.id,
    resourceRevision: resourceRevision(extra),
    reason: 'Checked privately with an operator',
  } as const
  const check = () => new Probes().run(s.ctx('operator'), s.config, 'extra')
  return { ...s, review, extra, request, check }
}

test('legacy observation approval binds an independent reviewer, original target, attempt and exact extra resource', async (t) => {
  const s = await observing(t)
  assert.deepEqual(s.review('viewer'), { canApprove: false, configured: true, choices: [] })
  const choice = { kind: 'text', resource: 'extra', resourceRevision: s.request.resourceRevision }
  assert.deepEqual(s.review()?.choices, [choice])
  const full = { ...s.request, id: s.id, version: s.read().version }
  assert.ok(command.safeParse(full).success)
  assert.equal(command.safeParse({ ...full, url: 'https://other.example' }).success, false)
  assert.throws(() => s.act(s.request, 'operator'))
  s.ctx('operator').member.roles.push('reviewer')
  assert.equal(s.review('operator')?.canApprove, false)
  assert.throws(() => s.act(s.request, 'operator'), /原申请人/)
  for (const patch of [
    { resource: 'plain' },
    { resource: 'probe' },
    { resource: 'other' },
    { resourceRevision: '0'.repeat(64) },
    { attempt: s.latest().id },
  ]) {
    assert.throws(() => s.act({ ...s.request, ...patch }, 'reviewer'))
  }
  s.project.environments[0]!.name = 'New destination'
  assert.equal(s.review(), undefined)
  assert.throws(() => s.act(s.request, 'reviewer'), /已变更/)
  s.project.environments[0]!.name = 'Production'
  const target = s.latest().targetRevision
  s.tick()
  await s.probe()
  assert.equal((await s.check()).attempt, undefined)
  s.tick()
  s.act(s.request, 'reviewer')
  assert.equal(s.review(), undefined)
  assert.deepEqual(s.latest().checks, ['probe'])
  assert.equal(s.latest().targetRevision, target)
  assert.equal(s.latest().supplement?.approvedBy.id, 'reviewer')
  assert.throws(() => s.act(s.request, 'reviewer'), /尚未补充/)
  assert.throws(() => s.act(close), /健康结果/)
  s.tick()
  assert.equal((await s.check()).attempt, s.attempt().id)
  assert.throws(() => s.act(close), /Order API/)
  await s.probe()
  s.extra.acceptance.expected = 'changed'
  assert.throws(() => s.act(close), /补充检查/)
  s.extra.acceptance.expected = 'ok'
  s.act(close)
  const { snapshot } = readEvidence(s.ctx('viewer'), s.id)
  assert.equal(snapshot.observations.length, 2)
  assert.equal(snapshot.observations[1]!.resource, 'extra')
  assert.equal(snapshot.observations[1]!.business?.resourceRevision, choice.resourceRevision)
  assert.deepEqual(snapshot.releases[0]!.supplement, {
    ...choice,
    approvedBy: 'reviewer',
    approvedAt: s.latest().supplement!.approvedAt,
    attempt: s.request.attempt,
    reasonSha256: digest(s.request.reason),
  })
  assert.doesNotMatch(JSON.stringify(snapshot), /Checked privately|127\.0\.0\.1/)
  assert.equal(s.calls.length, 1)
})
test('explicit production releases cannot use supplements, while a lost legacy supplement never blocks approved rollback', async (t) => {
  const current = await scenario(t)
  current.act(plan)
  current.dispatch()
  await current.pipelines.drain()
  current.receipt()
  assert.equal(current.latest().businessPolicy, 'http-v1')
  assert.equal(detail(current.ctx('reviewer'), current.id).businessReview, undefined)
  const s = await observing(t)
  assert.throws(() => current.act({ ...s.request, attempt: current.attempt().id }, 'reviewer'))
  s.act(s.request, 'reviewer')
  s.project.resources = s.project.resources.filter((r) => r.id !== 'extra')
  assert.throws(() => s.act(close), /补充检查/)
  s.act({ type: 'release.rollback', reason: 'Fallback after service failure' })
  s.dispatch()
  await s.pipelines.drain()
  s.receipt()
  assert.equal(s.latest().state, 'rolledBack')
  assert.equal(s.read().stage, 'development')
})
