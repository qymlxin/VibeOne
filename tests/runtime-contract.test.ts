import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runtimeBinding, runtimeKinds, runtimeReading } from '../packages/contracts/runtime.ts'
import {
  event,
  signedRequest,
  readDeployment,
  type Deployment,
  type RuntimeTarget,
} from '../packages/plugin-sdk/src/index.ts'
import { config, order, secrets } from './deployer-fixture.ts'
const active = 'sha256:' + 'a'.repeat(64),
  next = 'sha256:' + 'b'.repeat(64)
const target: RuntimeTarget = {
  kind: 'nginx',
  name: 'orders',
  scope: 'api.example /orders/',
  package: 'orders',
  profile: active,
}
const { signingKey } = secrets()
test('signed runtime work has one exact target with no command field or fallback to Kubernetes', () => {
  const job = { ...order(), image: undefined, runtime: target }
  const read = (task: Deployment, expected: RuntimeTarget | undefined) => {
    const request = event(
      job.project,
      job.attempt,
      'release.deploy.requested',
      job.requirement,
      new Date().toISOString(),
      task,
    )
    const { body, headers } = signedRequest(request, signingKey)
    return readDeployment(body, headers, {
      project: job.project,
      environment: job.environment,
      signingKey,
      runtime: expected,
    })
  }
  for (const kind of runtimeKinds) {
    const runtime = { ...target, kind }
    assert.deepEqual(read({ ...job, runtime }, runtime).runtime, runtime)
  }
  for (const changes of [
    { kind: 'traefik' as const },
    { name: 'other' },
    { profile: next },
    { scope: 'api.example /' },
    { package: 'other' },
    { command: 'ignored' },
  ]) {
    assert.throws(() => read({ ...job, runtime: { ...target, ...changes } }, target), /target/)
  }
  assert.throws(() => read({ ...job, image: config.image }, target), /target/)
  assert.throws(() => read(job, undefined), /target/)
  assert.throws(() => read({ ...job, runtime: undefined }, target), /target/)
})
test('actual and proposed routes must name distinct pools totalling 100%, without arbitrary display text', () => {
  const valid = {
    target,
    healthy: true,
    current: { digest: active, traffic: [{ pool: 'blue', weight: 100 }] },
    candidate: {
      digest: next,
      traffic: [
        { pool: 'blue', weight: 90 },
        { pool: 'green', weight: 10 },
      ],
    },
  }
  assert.deepEqual(runtimeReading.parse(valid), valid)
  for (const traffic of [
    undefined,
    [],
    [{ pool: 'blue', weight: 99 }],
    [
      { pool: 'blue', weight: 90 },
      { pool: 'blue', weight: 10 },
    ],
    [{ pool: 'blue;reload', weight: 100 }],
  ]) {
    assert.equal(
      runtimeReading.safeParse({ ...valid, current: { ...valid.current, traffic } }).success,
      false,
    )
  }
  for (const scope of ['http://example.com?token', '/etc/unit', 'a\nb'])
    assert.throws(() => runtimeBinding.parse({ ...target, scope }))
  assert.throws(() => runtimeReading.parse({ ...valid, candidate: valid.current }))
  assert.throws(() => runtimeReading.parse({ ...valid, target: { ...target, kind: 'pm2' } }))
  assert.throws(() => runtimeReading.parse({ ...valid, logs: 'private' }))
})
