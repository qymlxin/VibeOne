import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { delivery } from '../apps/deployer/delivery.ts'
import { Journal, Conflict } from '../apps/deployer/journal.ts'
import { event, signedRequest, type Deployment } from '../packages/plugin-sdk/src/index.ts'
import {
  config,
  order,
  rollback,
  secrets,
  current,
  next,
  object,
  update,
} from './deployer-fixture.ts'
const signal = new AbortController().signal
function setup(t: TestContext) {
  const log = new Journal(':memory:', config)
  t.after(() => log.close())
  const data = object()
  const requests: string[] = []
  const reports: string[] = []
  const calls: { url: string; authorization: string | null; redirect: unknown }[] = []
  const controls = { patch: 'normal', receipt: 'normal' }
  const engine = delivery(config, secrets, log, async (url, options) => {
    const method = options!.method!
    calls.push({
      url: String(url),
      authorization: new Headers(options!.headers).get('authorization'),
      redirect: options!.redirect,
    })
    requests.push(method)
    if (method === 'GET') return Response.json(data)
    if (method === 'POST') {
      reports.push(String(options!.body))
      if (controls.receipt === 'lost') throw Error('Dropped')
      if (controls.receipt === 'unverified') return Response.json({ id: 'ONE-2', version: 12 })
      return Response.json({ id: 'ONE-1', duplicate: true })
    }
    if (controls.patch === 'conflict')
      return Response.json({ message: 'sensitive log' }, { status: 409 })
    if (controls.patch === 'not-sent') throw Error('Before patch')
    const ops = JSON.parse(String(options!.body))
    const image = ops.find((op: { op: string }) => op.op === 'replace').value
    const tag = ops.at(-1).value
    update(data, tag, image)
    if (controls.patch === 'lost') throw Error('Lost reply')
    if (controls.patch === 'drift') data.metadata.generation++
    if (controls.patch === 'deadline') {
      data.status.readyReplicas = 1
      data.status.conditions = [
        { type: 'Progressing', status: 'False', reason: 'ProgressDeadlineExceeded' },
      ]
    }
    return Response.json(data)
  })
  function accept(job: Deployment, key = secrets().signingKey) {
    const payload = event(
      job.project,
      job.attempt,
      'release.' + job.action + '.requested',
      job.requirement,
      new Date().toISOString(),
      job,
    )
    const { headers, body } = signedRequest(payload, key)
    return engine.accept(Buffer.from(body), headers)
  }
  return { log, data, controls, requests, reports, calls, accept, recover: engine.recover }
}
test('a signed duplicate cannot relaunch a change, rollback needs a different signed attempt', async (t) => {
  const s = setup(t),
    job = order()
  assert.throws(() => s.accept(job, randomUUID()), /signature/)
  assert.throws(() => s.accept({ ...job, image: undefined }), /target/)
  assert.throws(() => s.accept({ ...job, artifact: 'tag:latest' }), Conflict)
  const work = s.accept(job)
  assert.equal(s.log.active()?.state, 'accepted')
  assert.deepEqual(s.requests, [])
  assert.equal(s.accept(job).start, undefined)
  const receipt = await work.start!(signal)
  assert.equal(receipt.state, 'settled')
  assert.equal(receipt.report?.success, true)
  assert.match(receipt.report!.evidence, /Generation 6 · Ready 2\/2/)
  assert.equal(s.data.spec.template.spec.containers[1]!.image, next)
  assert.equal(s.accept(job).start, undefined)
  assert.throws(() => s.accept({ ...job, attempt: randomUUID() }), Conflict)
  const back = rollback(job)
  const reverted = await s.accept(back).start!(signal)
  assert.equal(reverted.report?.success, true)
  assert.equal(reverted.report?.artifact, job.fallback)
  assert.equal(s.data.spec.template.spec.containers[1]!.image, current)
  assert.deepEqual(s.requests, ['GET', 'PATCH', 'GET', 'POST', 'GET', 'PATCH', 'GET', 'POST'])
  for (const call of s.calls) {
    assert.equal(call.redirect, 'error')
    if (call.url.startsWith(config.workspace)) {
      assert.equal(call.url, config.workspace + '/api/hooks/ONE/receipts/live')
      assert.equal(call.authorization, 'Bearer ' + secrets().receiptKey)
    } else {
      assert.equal(call.url, config.kubernetes + '/apis/apps/v1/namespaces/shop/deployments/orders')
      assert.equal(call.authorization, 'Bearer ' + secrets().token)
    }
  }
})
test('lost patch response requires a read before receipt, which can only retry identical content', async (t) => {
  const s = setup(t),
    job = order()
  s.controls.patch = 'lost'
  const uncertain = await s.accept(job).start!(signal)
  assert.equal(uncertain.state, 'uncertain')
  assert.equal(s.reports.length, 0)
  assert.equal(s.accept(job).start, undefined)
  assert.throws(() => s.accept(order()), Conflict)
  s.controls.receipt = 'lost'
  const pending = await s.recover(job.attempt, signal)
  assert.equal(pending.state, 'receipt')
  assert.equal(pending.report?.success, true)
  s.controls.receipt = 'unverified'
  assert.equal((await s.recover(job.attempt, signal)).state, 'receipt')
  s.controls.receipt = 'normal'
  assert.equal((await s.recover(job.attempt, signal)).state, 'settled')
  assert.equal((await s.recover(job.attempt, signal)).state, 'settled')
  assert.equal(new Set(s.reports).size, 1)
  assert.deepEqual(s.requests, ['GET', 'PATCH', 'GET', 'POST', 'POST', 'POST'])
})
test('unknown mutation without image change requires obsolete version and explicit confirmation', async (t) => {
  const s = setup(t),
    job = order()
  s.controls.patch = 'not-sent'
  assert.equal((await s.accept(job).start!(signal)).state, 'uncertain')
  assert.equal((await s.recover(job.attempt, signal, true)).state, 'uncertain')
  s.data.metadata.resourceVersion = '125'
  assert.equal((await s.recover(job.attempt, signal)).state, 'uncertain')
  assert.equal(s.reports.length, 0)
  const settled = await s.recover(job.attempt, signal, true)
  assert.equal(settled.report?.success, false)
  assert.match(settled.report!.evidence, /obsolete/)
  assert.equal(s.requests.filter((method) => method === 'PATCH').length, 1)
})
test('drift cannot be reconciled as completed or untouched', async (t) => {
  const s = setup(t),
    job = order()
  s.controls.patch = 'drift'
  assert.equal((await s.accept(job).start!(signal)).state, 'uncertain')
  assert.equal((await s.recover(job.attempt, signal, true)).state, 'uncertain')
  assert.deepEqual(s.requests, ['GET', 'PATCH', 'GET'])
  assert.deepEqual(s.reports, [])
})
test('preflight, a rejected write, a rollout deadline and interrupted reservation produce distinct failures', async (t) => {
  const s = setup(t),
    job = order()
  s.data.spec.paused = true
  const preflight = await s.accept(order()).start!(signal)
  assert.equal(preflight.report?.success, false)
  assert.deepEqual(s.requests, ['GET', 'POST'])
  s.data.spec.paused = false
  s.controls.patch = 'conflict'
  const rejected = await s.accept(order()).start!(signal)
  assert.match(rejected.report!.evidence, /HTTP 409/)
  assert.doesNotMatch(rejected.report!.evidence, /sensitive/)
  s.controls.patch = 'deadline'
  const failure = await s.accept(job).start!(signal)
  assert.equal(failure.report?.success, false)
  assert.match(failure.report!.evidence, /ProgressDeadlineExceeded/)
  const stopped = order()
  s.accept(stopped)
  const result = await s.recover(stopped.attempt, signal)
  assert.equal(result.report?.success, false)
  assert.match(result.report!.evidence, /before/)
  assert.deepEqual(s.requests, [
    'GET',
    'POST',
    'GET',
    'PATCH',
    'POST',
    'GET',
    'PATCH',
    'GET',
    'POST',
    'POST',
  ])
})
