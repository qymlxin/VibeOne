import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { scenario, loopback, fixture, type WithoutRef } from './fixtures.ts'
import { artifact, quality, buildEvent } from './build-fixture.ts'
import { acceptBuild, parseBuild } from '../apps/server/builds.ts'
import { confirm, releaseCommand, Pipelines } from '../apps/server/releases.ts'
import { holder } from '../apps/server/environments.ts'
import { Probes } from '../apps/server/probes.ts'
import { detail } from '../apps/server/views.ts'
import { digest } from '../apps/server/config.ts'
import { readEvidence } from '../apps/server/evidence.ts'
import type { ReleaseCommand } from '../packages/contracts/commands.ts'
import type { Permission } from '../packages/contracts/model.ts'

const path = ['stage', 'canary', 'live']
const decide = { type: 'release.decide', outcome: 'approve', reason: 'Ready' } as const
const plan = {
  type: 'release.plan',
  environment: path[0]!,
  artifact,
  fallback: 'orders:stable',
  strategy: 'Observe before continuing',
} as const
const dispatch = { type: 'release.dispatch' } as const
const close = { type: 'release.close', evidence: 'Matched SLO' } as const
const pass = {
  type: 'release.promote',
  nextEnvironment: 'canary',
  evidence: 'Preview verified',
} as const
function config(url: string) {
  return {
    quality,
    promotionPath: path,
    resources: path.map((environment) => ({
      id: environment + '-ready',
      name: 'Health',
      owner: 'Ops',
      environment,
      type: 'http',
      url: url + '/ready',
      acceptance: { kind: 'text', expected: 'ok' },
    })),
    environments: path.map((id) => ({
      id,
      name: id,
      production: id === 'live',
      checks: [id + '-ready'],
      ...(id === 'live'
        ? { delivery: 'webhook', url, signingKey: 'SIGN', receiptKey: 'RECEIPT' }
        : { delivery: 'manual' }),
    })),
  }
}
test('route validation requires checked immutable builds, known distinct steps and production last', (t) => {
  const input = config('https://example.org')
  const check = (patch: object) => fixture(t, { ...input, ...patch })
  assert.throws(() => check({ quality: undefined }), /build checks/)
  assert.throws(() => check({ promotionPath: ['stage'] }))
  assert.throws(() => check({ promotionPath: ['stage', 'stage'] }), /Duplicate/)
  assert.throws(() => check({ promotionPath: ['stage', 'unknown'] }), /Unknown/)
  assert.throws(() => check({ promotionPath: ['live', 'canary'] }), /last/)
  check({})
})

async function setup(t: TestContext) {
  let now = Date.now()
  const url = await loopback(t, (_req, res) =>
    res.writeHead(200, { 'content-type': 'text/plain' }).end('ok'),
  )
  const s = scenario(t, config(url), () => new Date(now).toISOString())
  const { id, store, project, read, advance, change, ctx } = s
  const act = (c: WithoutRef<ReleaseCommand>, role: Permission = 'admin') =>
    store.atomic(() => releaseCommand(ctx(role), { ...c, id, version: read().version }))
  const build = (token: string) => {
    advance('development')
    for (const task of read().tasks)
      change(
        { type: 'task.move', taskId: task.id, status: 'done', evidence: 'PR #55' },
        'developer',
      )
    const ref = acceptBuild(
      store,
      project,
      parseBuild(buildEvent(id, read().version, token), {
        'content-type': 'application/cloudevents+json',
      }),
    )
    change({ type: 'review.submit', build: ref.id, evidence: 'PR #55' }, 'developer')
    advance('release')
    return ref.id
  }
  const current = () => read().releases.at(-1)!
  const receipt = (success = true) =>
    act(
      {
        type: 'release.receipt',
        attempt: current().attempts.at(-1)!.id,
        success,
        evidence: 'Confirmed',
      },
      'operator',
    )
  const check = async () => {
    now += 5
    return new Probes().run(ctx('operator'), s.config, current().checks[0]!)
  }
  const deploy = (environment = 'stage') => {
    act({ ...plan, environment }, 'developer')
    act(decide, 'reviewer')
    act(dispatch, 'operator')
    if (environment !== 'live') receipt()
  }
  const buildId = build('first-build')
  const promote = async () => {
    deploy()
    await check()
    act(pass, 'operator')
  }
  return {
    ...s,
    act,
    build,
    buildId,
    current,
    receipt,
    check,
    deploy,
    promote,
    elapse: (offset: number) => {
      now += offset
    },
  }
}
test('three environments require independent receipts and fresh checks, then freeze all steps once', async (t) => {
  const {
    ctx,
    id,
    act,
    promote,
    read,
    store,
    project,
    config,
    check,
    current,
    buildId,
    deploy,
    receipt,
    elapse,
  } = await setup(t)
  const state = () => detail(ctx('viewer'), id)
  assert.equal(state().promotion?.index, 0)
  assert.throws(() => act({ ...plan, environment: 'live' }), /依次/)
  await promote()
  const first = current()
  assert.equal(first.state, 'promoted')
  assert.equal(first.promotion?.verification?.actor.id, 'operator')
  assert.equal(holder(store, project.id, 'stage'), undefined)
  assert.equal(state().hasEvidence, false)
  assert.throws(() => act(close), /回执/)
  assert.throws(() => act({ ...plan, environment: 'canary', artifact: 'other' }), /制品/)
  assert.throws(() => act(plan), /依次/)
  act({ ...plan, environment: 'canary' })
  act({ ...decide, outcome: 'return' }, 'reviewer')
  assert.throws(() => act({ ...plan, environment: 'live' }), /依次/)
  deploy('canary')
  assert.equal(current().promotion?.from, first.id)
  assert.throws(() => act(close), /下一环境/)
  const next = { ...pass, nextEnvironment: 'live' }
  assert.throws(() => act(next), /健康/)
  await check()
  elapse(610000)
  assert.throws(() => act(next), /健康/)
  await check()
  assert.throws(() => act(next, 'developer'), /权限/)
  assert.throws(() => act(pass), /下一环境/)
  act(next, 'operator')
  const second = current()
  assert.equal(state().promotion?.index, 2)
  assert.equal(holder(store, project.id, 'canary'), undefined)
  deploy('live')
  assert.throws(() => receipt(), /回执/)
  await new Pipelines(config, store).drain()
  const attempt = current().attempts[0]!.id
  const reply = { requirement: id, attempt, artifact, success: true, evidence: 'Ready' }
  assert.throws(() => confirm(store, project, 'canary', reply), /回执/)
  assert.throws(
    () => confirm(store, project, 'live', { ...reply, attempt: first.attempts[0]!.id }),
    /回执/,
  )
  confirm(store, project, 'live', reply)
  assert.throws(() => act(close), /健康/)
  assert.throws(() => act(pass), /下一环境/)
  await check()
  act(close, 'operator')
  assert.equal(read().stage, 'done')
  const { snapshot } = readEvidence(ctx('viewer'), id)
  assert.deepEqual(
    snapshot.releases.map((p) => p.state),
    ['promoted', 'rejected', 'promoted', 'closed'],
  )
  assert.ok(snapshot.releases.every((p) => p.buildId === buildId))
  assert.deepEqual(
    snapshot.observations.map((p) => p.resource),
    path.map((k) => k + '-ready'),
  )
  assert.equal(snapshot.releases[0]?.promotion?.verification?.evidenceSha256, digest(pass.evidence))
  assert.equal(snapshot.releases.at(-1)?.promotion?.from, second.id)
  assert.equal(snapshot.observations.at(-1)?.attempt, attempt)
  assert.equal(holder(store, project.id, 'live'), undefined)
  assert.ok(!JSON.stringify(snapshot).includes(pass.evidence))
  assert.throws(() => act(close), /评审/)
})
test('a changed downstream destination blocks earlier approval, verification and continuation', async (t) => {
  const { act, ctx, id, project, check, receipt } = await setup(t)
  const down = project.environments.at(-1)!
  const change = () => {
    down.name += ' updated'
  }
  const restore = () => {
    down.name = 'live'
  }
  act(plan)
  change()
  assert.equal(detail(ctx(), id).promotion?.changed, true)
  assert.throws(() => act(decide), /变更/)
  restore()
  act(decide)
  change()
  assert.throws(() => act(dispatch), /变更/)
  restore()
  act(dispatch)
  receipt()
  await check()
  change()
  assert.throws(() => act(pass), /变更/)
  restore()
  act(pass)
  const next = { ...plan, environment: 'canary' }
  project.promotionPath = undefined
  assert.throws(() => act(next), /变更/)
  project.promotionPath = [...path]
  act(next)
})
test('rework and rollback both invalidate verified steps, even for identical artifact bytes', async (t) => {
  const { act, ctx, id, read, build, buildId, current, receipt, promote, deploy } = await setup(t)
  await promote()
  act({ type: 'release.rework', reason: 'new approval' }, 'reviewer')
  assert.equal(read().stage, 'development')
  assert.notEqual(build('second-build'), buildId)
  assert.equal(detail(ctx(), id).promotion?.index, 0)
  assert.throws(() => act({ ...plan, environment: 'canary' }), /依次/)
  await promote()
  deploy('canary')
  act({ type: 'release.rollback', reason: 'verify updated candidate' }, 'operator')
  act(decide, 'reviewer')
  act(dispatch, 'operator')
  receipt()
  assert.equal(current().state, 'rolledBack')
  assert.equal(read().stage, 'development')
  build('third-build')
  assert.equal(detail(ctx(), id).promotion?.index, 0)
  assert.throws(() => act({ ...plan, environment: 'canary' }), /依次/)
  act(plan)
  assert.equal(current().promotion?.from, undefined)
})
test('a failed step can only retry the same environment and still needs another approval', async (t) => {
  const { act, receipt, promote, current, store, project } = await setup(t)
  await promote()
  const request = { ...plan, environment: 'canary' }
  act(request)
  act(decide)
  act(dispatch)
  receipt(false)
  assert.equal(current().state, 'failed')
  assert.throws(() => act({ ...plan, environment: 'live' }), /依次/)
  assert.ok(holder(store, project.id, 'canary'))
  act(request)
  assert.equal(current().promotion?.index, 1)
  assert.throws(() => act(dispatch), /尚未批准/)
})

test('dispatch rechecks the complete path after approval before sending anything', async (t) => {
  const { promote, check, deploy, act, current, project, store, config } = await setup(t)
  await promote()
  deploy('canary')
  await check()
  act({ ...pass, nextEnvironment: 'live' }, 'operator')
  deploy('live')
  project.promotionPath = ['canary', 'live']
  assert.equal(current().attempts[0]?.state, 'pending')
  await new Pipelines(config, store).drain()
  assert.equal(current().attempts[0]?.state, 'uncertain')
  assert.equal(current().attempts[0]?.dispatchedAt, undefined)
  project.promotionPath = [...path]
  await new Pipelines(config, store).drain()
  assert.equal(current().attempts[0]?.state, 'uncertain')
})
