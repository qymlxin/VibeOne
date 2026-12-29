import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { fixture, sampleBrief, testKey } from './fixtures.ts'
import { triage } from '../apps/server/intake.ts'
import { receiveVerified } from '../apps/server/return-address.ts'
import { feedbackDesk, performFeedback } from '../apps/server/feedback.ts'
import type { PostFeedback } from '../apps/server/feedback-post.ts'
import { createServer } from '../apps/server/server.ts'

function setup(t: TestContext) {
  let clock = Date.now()
  const { config, store, project, member } = fixture(
    t,
    {
      dingtalk: {
        appId: 'ding',
        secret: 'APP_VALUE',
        conversations: ['group'],
        feedback: { conversations: ['group'], robotCode: 'robot' },
      },
    },
    () => new Date(clock).toISOString(),
  )
  const ctx = { project, store, member: member('product') }
  const { id } = store.atomic(() => {
    const items = ['a', 'b'].map(
      (externalId) =>
        receiveVerified(store, project, {
          source: 'dingtalk',
          externalId,
          origin: 'Private group',
          author: 'Private author',
          text: 'Private problem',
          chat: { address: 'group', group: true, robotCode: 'robot' },
        }).id,
    )
    return triage(ctx, { type: 'requirement.create', items, value: sampleBrief })
  })
  const review = () => {
    const target = feedbackDesk(ctx, id).targets[0]!,
      option = target.options[0]!
    return { action: 'send', source: target.source, topic: option.topic, review: option.review }
  }
  return {
    config,
    ctx,
    member,
    id,
    review,
    tick: () => {
      clock += 61000
    },
  }
}
test('only product staff can send a verified current status once, even for simultaneous browser submits', async (t) => {
  const { ctx, id, review, member } = setup(t)
  const report = feedbackDesk(ctx, id)
  assert.equal(report.targets.length, 1)
  assert.equal(report.targets[0]?.options.length, 3)
  assert.doesNotMatch(JSON.stringify(report), /Private|APP_VALUE|订单|脱敏/)
  const body = review()
  let attempt = 0
  let finish: () => void = () => {}
  const pause = new Promise<void>((r) => {
    finish = r
  })
  const send: PostFeedback = async (data) => {
    attempt++
    assert.equal(data.current(), true)
    assert.equal(data.message, report.targets[0]?.options[0]?.message)
    assert.equal(data.route.address, 'group')
    await pause
    return { state: 'accepted', reference: 'posted-17' }
  }
  for (const role of ['operator', 'reviewer', 'developer', 'viewer'] as const) {
    const denied = { ...ctx, member: member(role) }
    assert.throws(() => feedbackDesk(denied, id))
    await assert.rejects(performFeedback(denied, id, body, send))
  }
  await assert.rejects(performFeedback({ ...ctx, member: member('admin') }, id, body, send), /变化/)
  await assert.rejects(performFeedback(ctx, id, { ...body, text: 'unreviewed' }, send))
  await assert.rejects(performFeedback(ctx, id, { ...body, topic: 'scenario' }, send), /变化/)
  const result = performFeedback(ctx, id, body, send)
  assert.equal(feedbackDesk(ctx, id).history[0]?.state, 'sending')
  await assert.rejects(performFeedback(ctx, id, body, send), /变化/)
  finish()
  assert.equal((await result).reference, 'posted-17')
  assert.equal(feedbackDesk(ctx, id).targets[0]?.options[0]?.canSend, false)
  await assert.rejects(performFeedback(ctx, id, review(), send))
  assert.equal(attempt, 1)
  const events = ctx.store.history('ONE').filter((row) => row.type.startsWith('feedback.'))
  assert.deepEqual(
    events.map((e) => e.type),
    ['feedback.accepted', 'feedback.started'],
  )
  assert.doesNotMatch(JSON.stringify(events), /posted-17|Private|group/)
  assert.equal(ctx.store.get('ONE', 'requirement', id).version, 1)
})
test('ambiguous feedback needs a documented resolution before a fresh, deliberate retry', async (t) => {
  const { ctx, id, review } = setup(t)
  const blocked = review()
  const failed = await performFeedback(ctx, id, blocked, async () => {
    throw Error('private credentials')
  })
  assert.equal(failed.state, 'unknown')
  assert.doesNotMatch(JSON.stringify(failed), /private credentials/)
  let calls = 0
  const post: PostFeedback = async () => {
    calls++
    return { state: 'accepted', reference: 'second' }
  }
  await assert.rejects(performFeedback(ctx, id, review(), post))
  const answer = {
    action: 'reconcile',
    id: failed.id,
    version: failed.version,
    resolution: 'missing',
    reference: 'lookup-561',
  }
  await assert.rejects(performFeedback(ctx, id, { ...answer, reference: '' }, post))
  assert.equal((await performFeedback(ctx, id, answer, post)).state, 'missing')
  await assert.rejects(performFeedback(ctx, id, answer, post))
  await assert.rejects(performFeedback(ctx, id, blocked, post))
  assert.equal(calls, 0)
  const newAttempt = await performFeedback(ctx, id, review(), post)
  assert.equal(newAttempt.attempts, 2)
  assert.equal(newAttempt.state, 'accepted')
  assert.deepEqual(
    feedbackDesk(ctx, id).history.map((h) => h.reference),
    ['second', 'lookup-561'],
  )
  assert.equal(calls, 1)
})
test('stale previews, late provider completions and withdrawn channels cannot supersede a human result', async (t) => {
  const { ctx, id, tick, review } = setup(t)
  const start = review()
  const update = () =>
    ctx.store.atomic(() =>
      ctx.store.save('ONE', 'requirement', {
        ...ctx.store.get('ONE', 'requirement', id),
        stage: 'development',
      }),
    )
  update()
  await assert.rejects(
    performFeedback(ctx, id, start, async () => {
      throw Error()
    }),
    /变化/,
  )
  assert.equal(feedbackDesk(ctx, id).targets[0]?.options.length, 1)
  let finish: () => void = () => {}
  const pause = new Promise<void>((r) => {
    finish = r
  })
  const pending = performFeedback(ctx, id, review(), async (data) => {
    update()
    assert.equal(data.current(), false)
    await pause
    return { state: 'accepted', reference: 'late' }
  })
  tick()
  const stale = feedbackDesk(ctx, id).history[0]!
  assert.equal(stale.state, 'unknown')
  const body = {
    action: 'reconcile',
    id: stale.id,
    version: stale.version,
    resolution: 'confirmed',
    reference: 'provider-id',
  }
  await performFeedback(ctx, id, body, async () => {
    throw Error('unexpected')
  })
  finish()
  await assert.rejects(pending, /更新/)
  delete ctx.project.dingtalk!.feedback
  const desk = feedbackDesk(ctx, id)
  assert.equal(desk.targets.length, 0)
  assert.equal(desk.history[0]!.state, 'confirmed')
  assert.equal(desk.history[0]!.reference, 'provider-id')
})
test('feedback HTTP grants cannot address another project or post a client-selected destination', async (t) => {
  const { ctx, config, id, review } = setup(t)
  const app = await createServer({ store: ctx.store, config, origin: 'https://work.example' })
  t.after(() => app.close())
  const url = '/api/projects/ONE/requirements/' + id + '/feedback'
  const headers = (id: string) => ({
    host: 'work.example',
    authorization: 'Bearer ' + testKey('USER_' + id),
  })
  assert.equal((await app.inject({ url, headers: headers('PRODUCT') })).statusCode, 200)
  assert.equal((await app.inject({ url, headers: headers('VIEWER') })).statusCode, 403)
  assert.equal(
    (await app.inject({ url: url.replace('/ONE/', '/TWO/'), headers: headers('PRODUCT') }))
      .statusCode,
    404,
  )
  assert.equal(
    (
      await app.inject({
        url,
        method: 'POST',
        payload: { ...review(), url: 'https://other.example' },
        headers: headers('PRODUCT'),
      })
    ).statusCode,
    400,
  )
  assert.equal(ctx.store.count('ONE', 'feedback'), 0)
})
