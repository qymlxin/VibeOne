import test from 'node:test'
import assert from 'node:assert/strict'
import { feedbackReport, feedbackReceipt } from '../packages/contracts/feedback.ts'
import { contracts } from '../scripts/contracts.ts'
import {
  original,
  privateQuestions,
  setupQuestions,
  transport,
} from './feishu-questions-fixture.ts'

test('a preview is local, restricted to product staff and scoped to exactly one linked Feishu source', async (t) => {
  const { read, menu, query, call, store, path, source, outbound } = await setupQuestions(t)
  const before = store.history('ONE')
  const desk = await call(path)
  assert.equal(feedbackReport.parse(desk.json()).targets[0]!.canAsk, true)
  assert.doesNotMatch(desk.body, /内部账号|内部结算|PRIVATE-ORDER/)
  for (const role of ['VIEWER', 'REVIEWER', 'OPERATOR', 'DEVELOPER'])
    assert.equal((await read(source, role)).statusCode, 403)
  assert.equal((await call(query(), undefined, 'PRODUCT', 'TWO')).statusCode, 404)
  assert.equal((await read('0'.repeat(64))).statusCode, 404)
  assert.equal((await read('om_root')).statusCode, 400)
  assert.equal((await call(path + '/questions')).statusCode, 400)
  assert.equal((await call(query() + '&template=text')).statusCode, 400)
  assert.equal((await call(query() + '&source=' + source)).statusCode, 400)
  assert.equal((await read()).headers['cache-control'], 'no-store')
  const report = await menu(),
    admin = await menu(source, 'ADMIN')
  assert.deepEqual(
    report.questions.map((q) => q.question),
    privateQuestions,
  )
  assert.equal(report.source, source)
  const reviews = new Set<string>()
  for (const q of report.questions) {
    assert.equal(q.options.length, 6)
    for (const option of q.options) {
      assert.equal(option.questionId, q.id)
      assert.equal(option.canSend, true)
      assert.ok(option.message.startsWith('【VibeOne · ONE-1 · ' + q.id + '】'))
      assert.doesNotMatch(
        option.message,
        /内部|PRIVATE-|oc_one|om_root|cli_questions|FEISHU_ASK_APP|ou_customer|订单导出/,
      )
      reviews.add(option.review)
    }
  }
  assert.equal(reviews.size, 12)
  assert.ok(admin.questions.every((q) => q.options.every((o) => !reviews.has(o.review))))
  assert.equal(store.count('ONE', 'feedback'), 0)
  assert.equal(store.count('ONE', 'run'), 0)
  assert.deepEqual(store.history('ONE'), before)
  assert.equal(outbound(), 0)
})

test('eligibility requires both original grants and both current grants, with no backfill or channel substitution', async (t) => {
  const { dispatch, ref, project, store, read, call, path, apply, source, outbound } =
    await setupQuestions(t)
  for (const chat_id of ['oc_inbound', 'oc_outbound', 'oc_two']) {
    await dispatch({ ...original, chat_id, message_id: 'om_' + chat_id })
  }
  const extra = store.list('ONE', 'intake', { status: 'pending' })
  const byChat = (chat: string) => extra.find((e) => e.origin === chat)!.id
  assert.equal((await read(byChat('oc_two'))).statusCode, 409)
  apply({ type: 'intake.link', ...ref(), items: extra.map((e) => e.id) })
  assert.equal((await read(byChat('oc_two'))).statusCode, 200)
  for (const room of ['oc_inbound', 'oc_outbound'])
    assert.equal((await read(byChat(room))).statusCode, 409)
  const link = project.feishu!
  link.replies!.conversations.push('oc_outbound')
  assert.equal((await read(byChat('oc_outbound'))).statusCode, 409)
  link.replies!.conversations = ['oc_two']
  assert.equal((await read(source)).statusCode, 409)
  const targets = (await call(path)).json().targets
  assert.equal(targets.find((r: { source: string }) => r.source === source).canAsk, undefined)
  link.feedback!.conversations.push('oc_inbound')
  assert.equal((await read(byChat('oc_inbound'))).statusCode, 409)
  assert.equal((await read(byChat('oc_two'))).statusCode, 409)
  assert.equal(outbound(), 0)
})

test('question previews follow the definition lifecycle including active work and withdrawal', async (t) => {
  const { runs, project, apply, menu, ref, path, read, call, outbound } = await setupQuestions(
    t,
    undefined,
    [],
  )
  assert.deepEqual((await menu()).questions, [])
  apply({ type: 'requirement.ask', ...ref(), question: 'Which date?' })
  assert.equal((await menu()).questions.length, 1)
  assert.equal(runs.claim(project, 'local', ['codex']), null)
  const run = apply({ type: 'run.queue', ...ref(), role: 'analyst', engine: 'codex' })
  assert.equal((await read()).statusCode, 409)
  apply({ type: 'run.cancel', id: run.id })
  apply({
    type: 'requirement.answer',
    ...ref(),
    questionId: 'Q-1',
    outcome: 'answered',
    note: 'Time of refund',
  })
  assert.deepEqual((await menu()).questions, [])
  apply({ type: 'requirement.confirm', ...ref() })
  assert.equal((await read()).statusCode, 409)
  assert.equal((await call(path)).json().targets[0].canAsk, undefined)
  apply({ type: 'requirement.withdraw', ...ref(), reason: 'Paused', iteration: null })
  assert.equal((await read()).statusCode, 409)
  assert.deepEqual((await call(path)).json().targets, [])
  assert.equal(outbound(), 0)
})

test('the same schemas cover ordinary feedback without exposing a direct reply flag', async (t) => {
  const { http } = transport()
  const { path, call } = await setupQuestions(t, http)
  const before = feedbackReport.parse((await call(path)).json())
  const { source, options } = before.targets[0]!
  const { topic, review } = options[0]!
  const response = await call(path, { action: 'send', source, topic, review })
  assert.equal(response.statusCode, 200)
  const ordinary = feedbackReceipt.parse(response.json())
  assert.equal(ordinary.state, 'accepted')
  assert.equal('direct' in ordinary, false)
  const report = feedbackReport.parse((await call(path)).json())
  assert.deepEqual(report.history, [ordinary])
  assert.equal(report.targets[0]!.options[0]!.canSend, false)
  assert.equal(feedbackReport.safeParse({ ...report, secret: 'private' }).success, false)
})

test('OpenAPI publishes a typed, read-only Feishu question preview', () => {
  const api = contracts('test')['openapi.json']
  const path = Object.keys(api.paths).find((k) => k.endsWith('/feedback/questions'))!
  assert.ok(path)
  assert.deepEqual(Object.keys(api.paths[path]!), ['get'])
  assert.match(JSON.stringify(api.paths[path]), /FeishuQuestionMenu/)
  assert.match(JSON.stringify(api.components.schemas.FeishuQuestionMenu), /questionId/)
  const actions = JSON.stringify(api.paths[path.replace('/questions', '')])
  assert.match(actions, /FeedbackReport/)
  assert.match(actions, /FeedbackReceipt/)
  assert.match(JSON.stringify(api.components.schemas.FeedbackReport), /canAsk/)
  assert.match(JSON.stringify(api.components.schemas.FeedbackReceipt), /direct/)
  assert.match(JSON.stringify(api.components.schemas.SourceReplyPage), /direct/)
})
