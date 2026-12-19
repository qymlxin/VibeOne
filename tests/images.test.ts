import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { fixture, scenario, loopback, testKey, type WithoutRef } from './fixtures.ts'
import { buildEvent, quality, artifact } from './build-fixture.ts'
import { acceptBuild, parseBuild } from '../apps/server/builds.ts'
import { boundImage } from '../apps/server/config.ts'
import { readEvidence } from '../apps/server/evidence.ts'
import { Probes } from '../apps/server/probes.ts'
import { confirm, Pipelines, releaseCommand } from '../apps/server/releases.ts'
import { readDeployment, type Deployment } from '../packages/plugin-sdk/src/index.ts'
import {
  toDigest,
  asArtifact,
  artifactDigest,
  validRepository,
} from '../packages/contracts/images.ts'
import type { ReleaseCommand } from '../packages/contracts/commands.ts'
import type { Permission } from '../packages/contracts/model.ts'
const image = { container: 'api', uid: randomUUID(), repository: 'registry.example/shop/orders' }
const target = { ...image, namespace: 'shop', deployment: 'orders', package: quality.package }
const previous = 'sha256:' + 'a'.repeat(64)
const fallback = asArtifact(previous, target)
const plan = {
  type: 'release.plan',
  artifact,
  fallback,
  environment: 'live',
  strategy: 'Roll out the reviewed image',
} as const
const approve = { type: 'release.decide', outcome: 'approve', reason: 'Verified' } as const
function policy(url = 'https://kubernetes.example') {
  const resource = {
    type: 'kubernetes',
    namespace: target.namespace,
    deployment: target.deployment,
    image,
    bearer: 'READ_ONLY',
    name: 'Deployment',
    id: 'app',
    owner: 'ops',
    environment: 'live',
    url,
  }
  const env = {
    id: 'live',
    name: 'Live',
    delivery: 'webhook',
    production: true,
    url,
    signingKey: 'SIGN',
    receiptKey: 'RECEIPT',
    checks: ['app'],
  }
  return { quality, resources: [resource], environments: [env] }
}
test('only exact registry paths and digests of the same package are accepted', () => {
  for (const value of [
    previous,
    fallback,
    fallback.replace('%3A', '%3a'),
    image.repository + '@' + previous,
  ]) {
    assert.equal(toDigest(value, target), previous)
  }
  for (const value of [
    'latest',
    image.repository + ':stable',
    fallback.replace('orders', 'other'),
    fallback.replace('%3A', 'sha256:'),
    previous + 'a',
    image.repository + '-other@' + previous,
  ]) {
    assert.equal(toDigest(value, target), undefined)
  }
  assert.equal(artifactDigest(previous, target.package), undefined)
  assert.throws(() => asArtifact('latest', target))
  for (const repo of [
    'orders',
    'acme/orders',
    'https://registry.example/app',
    'admin:pw@registry.example/app',
    'registry.example/app@latest',
    'registry.example/orders:v2',
    'registry.example/../orders',
    'registry.example:65536/orders',
    'registry.example//orders',
  ]) {
    assert.equal(validRepository(repo), false, repo)
  }
  assert.ok(validRepository('registry.example:5443/org-1/team_a/my.app'))
})
test('image matching requires CI, a named target, read credentials and an included webhook check', (t) => {
  const base = policy(),
    r = base.resources[0]!,
    env = base.environments[0]!
  const load = (patch: object) => fixture(t, { ...base, ...patch })
  assert.deepEqual(boundImage(load({}).project, 'live'), target)
  for (const patch of [
    { quality: undefined },
    { resources: [{ ...r, bearer: undefined }] },
    { resources: [{ ...r, namespace: '../outside' }] },
    { environments: [] },
    { environments: [{ ...env, checks: ['other'] }] },
    { resources: [{ ...r, image: { ...image, uid: 'orders' } }] },
    { resources: [{ ...r, image: { ...image, repository: 'some/app:latest' } }] },
    {
      environments: [
        { delivery: 'manual', name: 'Other', production: false, id: 'live', checks: ['app'] },
      ],
    },
    { resources: [r, { ...r, id: 'extra' }], environments: [{ ...env, checks: ['app', 'extra'] }] },
  ])
    assert.throws(() => load(patch))
})
function ready(t: TestContext, url: string) {
  let now = Date.now()
  const s = scenario(t, policy(url), () => new Date(now).toISOString())
  const { id, read, store, project, ctx, advance, change } = s
  const act = (c: WithoutRef<ReleaseCommand>, role: Permission = 'operator') =>
    store.atomic(() => releaseCommand(ctx(role), { ...c, id, version: read().version }))
  advance('development')
  for (const task of read().tasks)
    change({ type: 'task.move', taskId: task.id, status: 'done', evidence: 'PR #1' }, 'developer')
  const build = acceptBuild(
    store,
    project,
    parseBuild(buildEvent(id, read().version), { 'content-type': 'application/cloudevents+json' }),
  )
  change({ type: 'review.submit', build: build.id, evidence: 'CI passed' }, 'developer')
  advance('release')
  const dispatch = () => {
    act(approve, 'reviewer')
    act({ type: 'release.dispatch' })
  }
  return {
    ...s,
    act,
    dispatch,
    latest: () => read().releases.at(-1)!,
    tick: () => {
      now += 100
    },
  }
}
test('an image release freezes the checked destination and signs the same binding for the receiver', async (t) => {
  const received: Deployment[] = []
  const url = await loopback(t, async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    received.push(
      readDeployment(Buffer.concat(chunks), req.headers, {
        project: 'ONE',
        environment: 'live',
        image: target,
        signingKey: testKey('SIGN'),
      }),
    )
    res.writeHead(202).end()
  })
  const s = ready(t, url)
  for (const value of [
    'v1',
    previous,
    artifact,
    artifact.replace('%3A', '%3a'),
    fallback.replace('orders', 'other'),
  ]) {
    assert.throws(() => s.act({ ...plan, fallback: value }))
  }
  s.act(plan)
  assert.deepEqual(s.latest().image, target)
  const resource = s.project.resources[0]!
  assert.ok(resource.type === 'kubernetes' && resource.image)
  resource.image.uid = randomUUID()
  assert.throws(() => s.act(approve, 'reviewer'), /已变更/)
  resource.image.uid = target.uid
  s.dispatch()
  await new Pipelines(s.config, s.store).drain()
  assert.equal(s.latest().attempts[0]!.state, 'waiting')
  assert.deepEqual(received[0]?.image, target)
  assert.equal(received[0]?.fallback, fallback)
  assert.equal(received[0]?.artifact, artifact)
})

test('ready replicas on a drifted, paused or replaced workload cannot close a verified deployment', async (t) => {
  const app = { name: 'api', image: image.repository + '@' + previous }
  const expected = 'sha256:' + 'c'.repeat(64)
  const object = {
    kind: 'Deployment',
    metadata: {
      name: target.deployment,
      namespace: target.namespace,
      generation: 7,
      uid: target.uid,
      annotations: { private: 'private-marker' },
    },
    spec: {
      replicas: 2,
      paused: false,
      template: {
        spec: { containers: [{ name: 'another', image: 'outside.example/private-marker' }, app] },
      },
    },
    status: {
      replicas: 2,
      readyReplicas: 2,
      updatedReplicas: 2,
      availableReplicas: 2,
      observedGeneration: 7,
    },
  }
  const url = await loopback(t, (req, res) => {
    if (req.method === 'POST') {
      req.resume()
      res.writeHead(202).end()
      return
    }
    assert.equal(req.headers.authorization, 'Bearer ' + testKey('READ_ONLY'))
    assert.equal(req.url, '/apis/apps/v1/namespaces/shop/deployments/orders')
    res.end(JSON.stringify(object))
  })
  const s = ready(t, url)
  const probe = new Probes()
  const check = () => {
    s.tick()
    return probe.run(s.ctx('operator'), s.config, 'app')
  }
  const baseline = await check()
  assert.equal(baseline.status, 'healthy')
  assert.deepEqual(baseline.image, { generation: 7, uid: target.uid, digest: previous })
  s.act(plan)
  s.dispatch()
  await new Pipelines(s.config, s.store).drain()
  const attempt = s.latest().attempts[0]!
  assert.equal(attempt.state, 'waiting')
  confirm(s.store, s.project, 'live', {
    requirement: s.id,
    attempt: attempt.id,
    artifact,
    success: true,
    evidence: 'Rollout complete',
  })
  const finish = () => s.act({ type: 'release.close', evidence: 'Ready' })
  assert.throws(finish, /健康/)
  const drift = await check()
  assert.equal(drift.status, 'unhealthy')
  assert.match(drift.summary, /镜像与已批准版本不符/)
  assert.throws(finish, /健康/)
  for (const input of [
    'other.example/orders@' + expected,
    image.repository + ':stable',
    expected,
  ]) {
    app.image = input
    assert.equal((await check()).status, 'unhealthy')
  }
  app.image = image.repository + '@' + expected
  object.spec.paused = true
  assert.equal((await check()).status, 'unhealthy')
  object.spec.paused = false
  object.metadata.uid = randomUUID()
  assert.equal((await check()).status, 'unknown')
  object.metadata.uid = target.uid
  object.status.observedGeneration = 6
  assert.equal((await check()).status, 'unhealthy')
  assert.throws(finish, /健康/)
  object.status.observedGeneration = 7
  assert.equal((await check()).status, 'healthy')
  finish()
  const { snapshot } = readEvidence(s.ctx(), s.id)
  assert.equal(snapshot.observations[0]?.image?.digest, expected)
  assert.equal(snapshot.observations[0]?.image?.generation, 7)
  assert.doesNotMatch(
    JSON.stringify([s.store.history('ONE'), s.store.list('ONE', 'probe'), snapshot]),
    /private-marker/,
  )
  assert.doesNotMatch(JSON.stringify(snapshot), /registry\.example/)
})
