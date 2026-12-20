import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { event, signedRequest, type Deployment } from '../packages/plugin-sdk/src/index.ts'
import { hostDelivery, inspectHost } from '../apps/deployer/runtime/engine.ts'
import { Unchanged, type Driver } from '../apps/deployer/runtime/platform.ts'
import { Journal } from '../apps/deployer/journal.ts'
import { hostSpec, hostJob, priorDigest, nextDigest } from './runtime-fixture.ts'
import { rollback, secrets } from './deployer-fixture.ts'
const signal = new AbortController().signal
function setup(t: TestContext) {
  const journal = new Journal(':memory:', hostSpec)
  t.after(() => journal.close())
  const control = {
    digest: priorDigest,
    identity: 'before',
    healthy: true,
    mode: 'normal',
    writes: 0,
    failReceipt: false,
  }
  const reports: string[] = []
  const driver: Driver = {
    async read() {
      return {
        identity: control.identity,
        healthy: control.healthy,
        current: { digest: control.digest },
      }
    },
    async candidate(digest) {
      if (control.mode === 'missing') throw Error('private')
      return { digest }
    },
    async apply(_, candidate) {
      if (control.mode === 'drift') throw new Unchanged()
      if (control.mode === 'timeout') throw Error('lost')
      control.writes++
      control.identity = randomUUID()
      control.digest = candidate.digest
      control.healthy = control.mode !== 'unhealthy'
      if (control.mode === 'lost') throw Error('private')
    },
  }
  const engine = hostDelivery(
    { ...hostSpec, rolloutSeconds: 0 },
    secrets,
    journal,
    driver,
    async (url, options) => {
      assert.equal(String(url), hostSpec.workspace + '/api/hooks/ONE/receipts/live')
      assert.equal(
        new Headers(options!.headers).get('authorization'),
        'Bearer ' + secrets().receiptKey,
      )
      reports.push(String(options!.body))
      return Response.json(
        control.failReceipt ? { id: 'wrong', version: 9 } : { id: 'ONE-1', version: 9 },
      )
    },
  )
  function accept(job: Deployment) {
    const request = event(
      job.project,
      job.attempt,
      'release.' + job.action + '.requested',
      job.requirement,
      new Date().toISOString(),
      job,
    )
    const { body, headers } = signedRequest(request, secrets().signingKey)
    return engine.accept(Buffer.from(body), headers)
  }
  return { journal, accept, control, reports, driver, recover: engine.recover }
}
test('host reads distinguish candidates and reject missing packages, drift and unhealthy baselines', async (t) => {
  const s = setup(t)
  assert.equal((await inspectHost(hostSpec, s.driver, nextDigest)).candidate?.digest, nextDigest)
  await assert.rejects(inspectHost(hostSpec, s.driver, priorDigest))
  s.control.healthy = false
  await assert.rejects(inspectHost(hostSpec, s.driver, nextDigest))
  assert.equal((await s.accept(hostJob()).start!(signal)).report?.success, false)
  s.control.healthy = true
  for (const mode of ['missing', 'drift']) {
    s.control.mode = mode
    assert.equal((await s.accept(hostJob()).start!(signal)).report?.success, false)
  }
  assert.equal(s.control.writes, 0)
  assert.doesNotMatch(s.reports.join(''), /private/)
})
test('lost mutation response is observed once, receipt retried verbatim and rollback pinned to actual identity', async (t) => {
  const s = setup(t),
    job = hostJob()
  s.control.mode = 'lost'
  assert.equal((await s.accept(job).start!(signal)).state, 'uncertain')
  assert.equal(s.accept(job).start, undefined)
  assert.throws(() => s.accept(hostJob()))
  s.control.failReceipt = true
  assert.equal((await s.recover(job.attempt, signal)).state, 'receipt')
  s.control.failReceipt = false
  assert.equal((await s.recover(job.attempt, signal)).state, 'settled')
  assert.equal(s.reports[0], s.reports[1])
  assert.equal(s.control.writes, 1)
  s.control.identity = 'changed'
  const failed = await s.accept(rollback(job)).start!(signal)
  assert.equal(failed.report?.success, false)
  assert.equal(s.control.writes, 1)
})
test('a known unhealthy version can be rolled back with separate authorization', async (t) => {
  const s = setup(t),
    job = hostJob()
  s.control.mode = 'unhealthy'
  const failed = await s.accept(job).start!(signal)
  assert.equal(failed.report?.success, false)
  assert.equal(failed.appliedIdentity, s.control.identity)
  s.control.mode = 'normal'
  assert.equal((await s.accept(rollback(job)).start!(signal)).report?.success, true)
  assert.equal(s.control.digest, priorDigest)
  assert.equal(s.control.writes, 2)
})
test('recovery never submits interrupted work and requires unchanged identity for operator reconciliation', async (t) => {
  const s = setup(t),
    job = hostJob()
  s.accept(job)
  assert.equal((await s.recover(job.attempt, signal)).report?.success, false)
  s.control.mode = 'timeout'
  const second = hostJob()
  await s.accept(second).start!(signal)
  const before = s.control.identity
  s.control.identity = 'replacement'
  assert.equal((await s.recover(second.attempt, signal, true)).state, 'uncertain')
  s.control.identity = before
  assert.equal((await s.recover(second.attempt, signal, true)).state, 'settled')
  assert.equal(s.control.writes, 0)
})
