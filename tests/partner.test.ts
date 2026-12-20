import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import {
  intakeRequested,
  buildFinished,
  readDeployment,
  deploymentReceipt,
  event,
  signedRequest,
} from '../packages/plugin-sdk/src/index.ts'
import { parseBuild } from '../apps/server/builds.ts'
import { cloudEvent } from '../apps/server/channels.ts'
import { receipt } from '../apps/server/releases.ts'
import { testKey } from './fixtures.ts'
import { quality, artifact } from './build-fixture.ts'

const identity = {
  id: 'ci-120',
  source: quality.source,
  subject: 'build-120',
  time: new Date().toISOString(),
}
test('typed external ticket and CI envelopes interoperate with the HTTP schemas', () => {
  const entry = intakeRequested(identity, { author: 'User', text: '原文', origin: '支持工单' })
  assert.equal(cloudEvent(entry).text, '原文')
  const build = buildFinished(identity, artifact, {
    requirement: 'ONE-1',
    revision: 3,
    commit: 'd'.repeat(40),
    checks: quality.required.map((name) => ({ name, status: 'passed' })),
  })
  const parsed = parseBuild(JSON.parse(JSON.stringify(build)), {
    'content-type': 'application/cloudevents+json',
  })
  assert.equal(parsed.context.id, identity.id)
  assert.equal(parsed.subject.content.artifactId, artifact)
  assert.equal(parsed.customData.revision, 3)
})
test('CI helpers accept root trees in the commit object format and reject abbreviated or mixed identifiers', () => {
  const event = (size: number, tree?: string) =>
    buildFinished(identity, artifact, {
      requirement: 'ONE-1',
      revision: 1,
      commit: 'd'.repeat(size),
      tree,
      checks: [{ name: 'unit', status: 'passed' }],
    })
  const parse = (b: unknown) =>
    parseBuild(JSON.parse(JSON.stringify(b)), { 'content-type': 'application/cloudevents+json' })
  for (const size of [40, 64]) {
    const tree = 'a'.repeat(size)
    assert.equal(parse(event(size, tree)).customData.tree, tree)
    assert.equal(parse(event(size)).customData.tree, undefined)
    for (const wrong of [
      '',
      tree.slice(0, 12),
      tree.toUpperCase(),
      'b'.repeat(size === 40 ? 64 : 40),
    ])
      assert.throws(() => parse(event(size, wrong)))
  }
})
test('deployment helpers verify one expected direction, target, raw payload, event and idempotency identifier', () => {
  const signingKey = testKey('PIPE'),
    project = 'ONE',
    environment = 'prod'
  const receiver = { project, environment, signingKey }
  for (const action of ['deploy', 'rollback'] as const) {
    const attempt = randomUUID(),
      fallback = 'previous'
    const job = {
      action,
      attempt,
      fallback,
      release: randomUUID(),
      requirement: 'ONE-1',
      project,
      environment,
      artifact: action === 'deploy' ? artifact : fallback,
    }
    const msg = event(
      project,
      attempt,
      'release.' + action + '.requested',
      job.requirement,
      identity.time,
      job,
    )
    const { body, headers } = signedRequest(msg, signingKey)
    const accepted = readDeployment(Buffer.from(body), headers, receiver)
    assert.deepEqual(accepted, job)
    const image = {
      namespace: 'shop',
      deployment: 'orders',
      container: 'app',
      package: 'orders',
      uid: randomUUID(),
      repository: 'registry.example/shop/orders',
    }
    const bound = signedRequest({ ...msg, data: { ...job, image } }, signingKey)
    const target = { ...receiver, image }
    assert.deepEqual(readDeployment(bound.body, bound.headers, target), { ...job, image })
    assert.throws(() => readDeployment(body, headers, target), /target/)
    assert.throws(() => readDeployment(bound.body, bound.headers, receiver), /target/)
    for (const field of Object.keys(image)) {
      assert.throws(
        () =>
          readDeployment(bound.body, bound.headers, {
            ...target,
            image: { ...image, [field]: 'changed' },
          }),
        /target/,
      )
    }
    const extra = signedRequest(
      { ...msg, data: { ...job, image: { ...image, url: 'https://outside.example' } } },
      signingKey,
    )
    assert.throws(() => readDeployment(extra.body, extra.headers, target), /target/)
    assert.equal(receipt.parse(deploymentReceipt(accepted, false, 'Failed')).success, false)
    assert.throws(() => deploymentReceipt(accepted, true, ' '))
    assert.throws(() => readDeployment(body + ' ', headers, receiver), /signature/)
    assert.throws(
      () => readDeployment(body, headers, { ...receiver, environment: 'staging' }),
      /target/,
    )
    assert.throws(() => readDeployment(body, headers, { ...receiver, project: 'OTHER' }), /target/)
    assert.throws(
      () => readDeployment(body, { ...headers, 'idempotency-key': 'changed' }, receiver),
      /target/,
    )
    assert.throws(() => readDeployment(body, headers, receiver, Date.now() + 600_000), /signature/)
    const mismatch = signedRequest({ ...msg, subject: 'ONE-2' }, signingKey)
    assert.throws(() => readDeployment(mismatch.body, mismatch.headers, receiver), /target/)
  }
})
