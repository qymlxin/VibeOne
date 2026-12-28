import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { executeCommand } from '../apps/server/commands.ts'
import { sourceReplies } from '../apps/server/source-replies.ts'
import { replyPage } from '../packages/contracts/reply-page.ts'
import { sampleBrief } from './fixtures.ts'
import {
  acknowledgement,
  choice,
  messageLab,
  original,
  privateQuestions,
  response,
  setupQuestions,
  transport,
} from './feishu-questions-fixture.ts'

async function prepared(t: TestContext, result?: (i: number) => unknown) {
  const { http, sends } = transport(result)
  const data = await setupQuestions(t, http)
  const { ctx, menu, path, call } = data
  const page = (status = 'pending') => sourceReplies(ctx, { status }).items
  const approve = async (questionId = 'Q-2') => {
    const { body, chosen } = choice(await menu(), questionId)
    const receipt = (await call(path, body)).json()
    return { receipt, chosen }
  }
  return { ...data, page, approve, sends }
}

test('only the original human responding directly to the acknowledged prompt gets a hint, with no automatic decision or outbound action', async (t) => {
  const { page, approve, sends, store, call, dispatch, item, apply, ref, id } = await prepared(t)
  const { chosen } = await approve()
  const before = item()
  const previous = store.history('ONE').length
  await dispatch(response)
  await dispatch({
    ...response,
    content: JSON.stringify({ text: 'duplicate rewrite' }),
    parent_id: 'om_root',
  })
  const res = await call('source-replies?requirement=' + id)
  const rows = replyPage.parse(res.json()).items
  assert.equal(rows.length, 1)
  assert.deepEqual(rows, JSON.parse(JSON.stringify(page())))
  assert.deepEqual(rows[0]!.direct, {
    questionId: chosen.questionId,
    title: chosen.title,
    message: chosen.message,
  })
  assert.equal(rows[0]!.text, JSON.parse(response.content).text)
  assert.equal(rows[0]!.questions.length, 2)
  for (const patch of [{ mode: 'withdrawn' }, { provider: 'github' }, { questions: [] }]) {
    assert.equal(
      replyPage.safeParse({ more: false, items: [{ ...rows[0], ...patch }] }).success,
      false,
    )
  }
  assert.equal(rows[0]!.decision, undefined)
  assert.doesNotMatch(
    res.body,
    /om_root|om_reply|om_ask|ou_customer|oc_one|cli_questions|directParent|review":/,
  )
  assert.equal((await call('source-replies', undefined, 'VIEWER')).statusCode, 403)
  assert.deepEqual(item(), before)
  assert.equal(store.count('ONE', 'run'), 0)
  assert.equal(store.count('ONE', 'intake'), 1)
  assert.equal(store.count('ONE', 'sourceReply'), 1)
  const entries = store.history('ONE')
  assert.equal(entries.length, previous + 1)
  assert.equal(entries[0]!.type, 'reply.received')
  assert.equal(entries[0]!.requirement, undefined)
  assert.doesNotMatch(JSON.stringify(entries[0]), /om_|业务回复|Q-2|oc_one/)
  const { id: replyId, version } = rows[0]!
  // A reference identifies the parent only. A human still chooses the fact it resolves.
  apply({
    type: 'requirement.answer',
    ...ref(),
    questionId: 'Q-1',
    outcome: 'answered',
    note: '限制门店范围符合现有约定',
    reply: { id: replyId, version },
  })
  assert.equal(item().clarifications?.[0]?.decisions[0]?.reply?.id, replyId)
  assert.equal(item().clarifications?.[1]?.decisions.length, 0)
  assert.equal(page().length, 0)
  assert.equal(page('reviewed')[0]!.decision?.questionId, 'Q-1')
  assert.equal(page('reviewed')[0]!.direct, undefined)
  assert.equal(sends(), 1)
})

test('unknown authors, wrong roots, apps and rooms never become hints and copied text, deeper replies, topic or edited messages stay ordinary', async (t) => {
  const { page, approve, dispatch, store, sends } = await prepared(t)
  await approve()
  await dispatch(response, 'ou_other')
  await dispatch(response, 'ou_customer', 'cli_else')
  await dispatch(response, 'ou_customer', undefined, 'app')
  await dispatch({ ...response, root_id: 'om_else' })
  await dispatch({ ...response, chat_id: 'oc_two' })
  await dispatch({ ...response, chat_id: 'oc_denied' })
  assert.equal(store.count('ONE', 'sourceReply'), 0)
  const ordinary = [
    { parent_id: 'om_root', content: JSON.stringify({ text: 'Q-2 同意' }) },
    { parent_id: 'om_new' },
    { thread_id: 'omt_topic' },
    { update_time: '1797600030000' },
    { create_time: '1797600009000' },
    { updated: true },
    { deleted: true },
    { message_id: 'other' },
  ]
  for (const [i, patch] of ordinary.entries())
    await dispatch({ ...response, message_id: 'om_ordinary_' + i, ...patch })
  assert.equal(page().length, ordinary.length)
  assert.ok(page().every((row) => row.direct === undefined))
  await dispatch({ ...response, update_time: response.create_time, thread_id: '' })
  await dispatch({ ...response, message_id: 'om_next', parent_id: response.message_id })
  assert.equal(page().filter((r) => r.direct).length, 1)
  assert.ok(
    store.list('ONE', 'sourceReply').find((row) => row.externalId === 'om_reply')?.directParent,
  )
  assert.equal(sends(), 1)
})

test('early, ambiguous and repeated deliveries cannot be upgraded into direct evidence', async (t) => {
  const { page, approve, dispatch, store } = await prepared(t)
  await dispatch(response)
  await approve()
  await dispatch(response)
  assert.equal(page()[0]!.direct, undefined)
  const later = { ...response, message_id: 'om_next' }
  await dispatch(later)
  assert.equal(page().filter((r) => r.direct).length, 1)
  // Simulate a provider returning the same reference for a different question.
  await approve('Q-1')
  assert.equal(page().filter((r) => r.direct).length, 0)
  await dispatch({ ...later, message_id: 'om_next_2' })
  const latest = store.list('ONE', 'sourceReply').find((row) => row.externalId === 'om_next_2')
  assert.ok(latest)
  assert.equal(latest.directParent, undefined)
  assert.equal(page().length, 3)
})

test('an incomplete accepted receipt or human reconciliation gives no proof of a parent', async (t) => {
  const { page, approve, dispatch, call, path } = await prepared(t, (n) => {
    if (n === 2) throw Error('No receipt')
    const { data } = acknowledgement()
    return { code: 0, data: { ...data, parent_id: undefined } }
  })
  const first = (await approve()).receipt
  assert.equal(first.state, 'accepted')
  assert.equal(first.direct, false)
  await dispatch(response)
  const second = (await approve('Q-1')).receipt
  const reconcile = await call(path, {
    action: 'reconcile',
    id: second.id,
    version: second.version,
    resolution: 'confirmed',
    reference: 'om_filled',
  })
  assert.equal(reconcile.json().state, 'confirmed')
  await dispatch({ ...response, message_id: 'om_next', parent_id: 'om_filled' })
  assert.equal(page().length, 2)
  assert.ok(page().every((row) => row.direct === undefined))
})

test('different projects and different originals cannot reuse an acknowledgement with identical provider IDs', async (t) => {
  const { page, approve, dispatch, store, apply, ref, ctx, runs } = await prepared(t)
  await approve()
  await dispatch({ ...original, message_id: 'om_other_root' })
  const extra = store.list('ONE', 'intake', { status: 'pending' })[0]!
  apply({ type: 'intake.link', ...ref(), items: [extra.id] })
  await dispatch({ ...response, root_id: 'om_other_root' })
  assert.equal(page().length, 1)
  assert.equal(page()[0]!.direct, undefined)
  const project = { ...ctx.project, id: 'TWO' }
  const another = messageLab(store, project)
  const scope = { ...ctx, project }
  await another(original)
  const source = store.list('TWO', 'intake')[0]!
  executeCommand(scope, runs, randomUUID(), {
    type: 'requirement.create',
    items: [source.id],
    questions: privateQuestions,
    value: sampleBrief,
  })
  await another(response)
  const rows = sourceReplies(scope, {}).items
  assert.equal(rows.length, 1)
  assert.equal(rows[0]!.direct, undefined)
  assert.equal(store.count('TWO', 'feedback'), 0)
  assert.equal(store.count('ONE', 'sourceReply'), 1)
})

test('revocation, withdrawal and reopening invalidate hints without creating decisions, follow-ups or notifications', async (t) => {
  const { page, approve, dispatch, project, apply, ref, item, store, sends } = await prepared(t)
  await approve()
  await dispatch(response)
  assert.equal(page()[0]!.direct?.questionId, 'Q-2')
  const channel = project.feishu!
  const outbound = channel.feedback!
  channel.feedback = undefined
  assert.equal(page()[0]!.direct, undefined)
  await dispatch({ ...response, message_id: 'om_without_grant' })
  channel.feedback = outbound
  assert.equal(page().filter((r) => r.direct).length, 1)
  const inbound = channel.replies!
  channel.replies = undefined
  assert.ok(page().every((r) => r.mode === 'inactive' && !r.direct))
  channel.replies = inbound
  apply({ type: 'requirement.withdraw', ...ref(), reason: 'Paused', iteration: null })
  await dispatch({ ...response, message_id: 'om_withdrawn' })
  assert.ok(page().every((r) => r.mode === 'withdrawn' && !r.direct))
  assert.equal(store.history('ONE')[0]!.requirement, undefined)
  assert.equal(store.count('ONE', 'requirement'), 1)
  assert.equal(store.count('ONE', 'run'), 0)
  apply({ type: 'requirement.restore', ...ref(), reason: 'Recheck' })
  assert.equal(page().filter((r) => r.direct).length, 1)
  const update = (outcome: string) =>
    apply({
      type: 'requirement.answer',
      ...ref(),
      questionId: 'Q-2',
      outcome,
      note: '核对财务时间',
    })
  update('answered')
  assert.ok(page().every((r) => !r.direct))
  update('reopened')
  await dispatch({ ...response, message_id: 'om_old_round' })
  assert.equal(page().length, 4)
  assert.ok(page().every((r) => !r.direct && !r.decision))
  assert.ok(item().clarifications?.[1]?.decisions.every((d) => !d.reply))
  assert.equal(sends(), 1)
})
