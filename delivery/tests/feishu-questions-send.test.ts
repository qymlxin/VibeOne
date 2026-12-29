import assert from 'node:assert/strict'
import test from 'node:test'
import { feedbackReport, feedbackReceipt } from '../packages/contracts/feedback.ts'
import { chatReplyId } from '../apps/server/reply-thread.ts'
import { testKey } from './fixtures.ts'
import {
  setupQuestions,
  choice,
  transport,
  tenantToken,
  tokenUrl,
  messageUrl,
  acknowledgement,
  appLink,
} from './feishu-questions-fixture.ts'

test('only the approved public wording goes to the original chat and only on explicit product confirmation', async (t) => {
  const { http, requests } = transport()
  const { call, menu, store, path, item } = await setupQuestions(t, http)
  const { chosen, body } = choice(await menu())
  assert.equal(requests.length, 0)
  for (const patch of [
    { confirmed: false },
    { message: chosen.message },
    { text: '公开前内部调查' },
    { template: 'guest' },
    { target: 'oc_two' },
  ])
    assert.equal((await call(path, { ...body, ...patch })).statusCode, 400)
  for (const patch of [{ questionId: 'Q-1' }, { template: 'access' }])
    assert.equal((await call(path, { ...body, ...patch })).statusCode, 409)
  assert.equal((await call(path, body, 'ADMIN')).statusCode, 409)
  assert.equal((await call(path, body, 'REVIEWER')).statusCode, 403)
  assert.equal((await call(path, body, 'PRODUCT', 'TWO')).statusCode, 404)
  assert.equal(requests.length, 0)
  const sent = await call(path, body)
  assert.equal(sent.statusCode, 200)
  const receipt = feedbackReceipt.parse(sent.json())
  assert.deepEqual(feedbackReport.parse((await call(path)).json()).history[0], receipt)
  assert.equal(feedbackReceipt.safeParse({ ...receipt, resource: 'private' }).success, false)
  assert.equal(receipt.state, 'accepted')
  assert.equal(receipt.direct, true)
  assert.equal(receipt.title, 'Q-2 · 时间口径')
  assert.equal(receipt.reference, 'om_ask')
  assert.doesNotMatch(sent.body, /内部|PRIVATE-ORDER|questionAt|resource|原始正文/)
  assert.deepEqual(
    requests.map((r) => r.url),
    [tokenUrl, messageUrl],
  )
  for (const { init } of requests) {
    assert.equal(init.redirect, 'error')
    assert.equal(init.method, 'POST')
    assert.ok(init.signal)
  }
  assert.deepEqual(JSON.parse(String(requests[0]!.init.body)), {
    app_id: appLink.appId,
    app_secret: testKey(appLink.secret),
  })
  const { init } = requests[1]!
  assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer ' + tenantToken)
  const row = store.get('ONE', 'feedback', receipt.id)
  assert.equal(row.resource, chatReplyId('ONE', appLink.appId, 'oc_one', 'om_ask'))
  assert.equal(row.questionAt, new Date(1797600010000).toISOString())
  assert.equal(row.message, chosen.message)
  assert.equal(row.question?.id, 'Q-2')
  assert.deepEqual(JSON.parse(String(init.body)), {
    content: JSON.stringify({ text: chosen.message }),
    msg_type: 'text',
    uuid: row.request,
    reply_in_thread: false,
  })
  assert.doesNotMatch(String(init.body), /内部|PRIVATE-ORDER|ou_customer|原始正文|FEISHU_ASK/)
  assert.doesNotMatch(
    JSON.stringify(store.history('ONE').filter((r) => r.type.startsWith('feedback.'))),
    /内部|PRIVATE-ORDER|ou_customer|oc_one|om_ask|时间点|FEISHU_ASK/,
  )
  assert.equal(item().version, 1)
  assert.equal(store.count('ONE', 'run'), 0)
})

test('two tabs and different templates share one send per source and question round', async (t) => {
  function barrier() {
    let resolve!: () => void
    const promise = new Promise<void>((done) => {
      resolve = done
    })
    return { promise, resolve }
  }
  const started = barrier(),
    resume = barrier()
  const { http, sends } = transport(async () => {
    started.resolve()
    await resume.promise
    return acknowledgement()
  })
  const { path, call, menu } = await setupQuestions(t, http)
  const firstMenu = await menu()
  const first = call(path, choice(firstMenu).body).then((r) => r)
  try {
    await Promise.race([
      started.promise,
      first.then(() => {
        throw Error('Message not attempted')
      }),
    ])
    assert.equal((await call(path, choice(firstMenu, 'Q-2', 'access').body)).statusCode, 409)
    const waiting = (await menu()).questions[1]!
    assert.ok(waiting.options.every((o) => !o.canSend && o.state === 'sending'))
  } finally {
    resume.resolve()
  }
  assert.equal((await first).json().state, 'accepted')
  const accepted = await menu()
  assert.ok(accepted.questions[1]!.options.every((o) => !o.canSend && o.state === 'accepted'))
  assert.ok(accepted.questions[0]!.options.every((o) => o.canSend))
  assert.equal((await call(path, choice(accepted, 'Q-2', 'errors').body)).statusCode, 409)
  assert.equal(sends(), 1)
})

test('revoking inbound replies after token retrieval prevents a message even with outbound access', async (t) => {
  const { http, requests } = transport(undefined, () => {
    fixture.project.feishu!.replies!.conversations = ['oc_two']
  })
  const fixture = await setupQuestions(t, http)
  const { path, call, menu } = fixture
  assert.equal((await call(path, choice(await menu()).body)).json().state, 'rejected')
  assert.deepEqual(
    requests.map((r) => r.url),
    [tokenUrl],
  )
})

test('withdrawal, queued work and stale approvals block new requests', async (t) => {
  const { outbound, call, path, menu, ref, apply, runs, project } = await setupQuestions(t)
  const { body } = choice(await menu())
  assert.equal(runs.claim(project, 'local', ['codex']), null)
  const run = apply({ type: 'run.queue', ...ref(), role: 'analyst', engine: 'codex' })
  assert.equal((await call(path, body)).statusCode, 409)
  apply({ type: 'run.cancel', id: run.id })
  const fresh = choice(await menu()).body
  apply({ type: 'requirement.withdraw', ...ref(), reason: 'Paused', iteration: null })
  assert.equal((await call(path, fresh)).statusCode, 409)
  assert.equal(outbound(), 0)
})

test('manual confirmation of an unknown attempt locks retries but cannot create direct reply evidence', async (t) => {
  const { http, sends } = transport(() => {
    throw Error('No ack PRIVATE-ORDER')
  })
  const { path, menu, call, store } = await setupQuestions(t, http)
  const receipt = (await call(path, choice(await menu()).body)).json()
  assert.equal(receipt.state, 'unknown')
  assert.doesNotMatch(JSON.stringify(receipt), /PRIVATE-ORDER/)
  assert.equal((await call(path, choice(await menu(), 'Q-2', 'format').body)).statusCode, 409)
  const manual = (
    await call(path, {
      action: 'reconcile',
      id: receipt.id,
      version: receipt.version,
      resolution: 'confirmed',
      reference: 'om_ask',
    })
  ).json()
  assert.equal(manual.direct, false)
  assert.equal(manual.state, 'confirmed')
  assert.equal(store.get('ONE', 'feedback', manual.id).resource, undefined)
  assert.equal((await call(path, choice(await menu()).body)).statusCode, 409)
  assert.equal(sends(), 1)
})

test('a missing attempt needs fresh approval and a reopened question starts an independent round', async (t) => {
  const { http, sends } = transport((index) => {
    if (index === 1) throw Error('Timeout')
    return acknowledgement('om_' + index)
  })
  const { path, menu, call, apply, ref } = await setupQuestions(t, http)
  const old = choice(await menu()).body
  const pending = (await call(path, old)).json()
  assert.equal(pending.state, 'unknown')
  const missing = (
    await call(path, {
      action: 'reconcile',
      id: pending.id,
      version: pending.version,
      resolution: 'missing',
      reference: 'CASE-1',
    })
  ).json()
  assert.equal(missing.state, 'missing')
  assert.equal((await call(path, old)).statusCode, 409)
  const approved = choice(await menu()).body
  const retry = (await call(path, approved)).json()
  assert.equal(retry.attempts, 2)
  assert.equal(retry.state, 'accepted')
  assert.equal(retry.direct, true)
  const update = (outcome: string) =>
    apply({
      type: 'requirement.answer',
      ...ref(),
      questionId: 'Q-2',
      outcome,
      note: '时间口径已复核',
    })
  update('answered')
  assert.equal((await call(path, approved)).statusCode, 409)
  update('reopened')
  assert.equal((await call(path, approved)).statusCode, 409)
  const reopened = (await call(path, choice(await menu()).body)).json()
  assert.equal(reopened.state, 'accepted')
  assert.equal(reopened.attempts, 1)
  assert.notEqual(reopened.id, retry.id)
  assert.equal(sends(), 3)
})
