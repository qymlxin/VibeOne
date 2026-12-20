import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { github, dingtalk, feishu, cloudEvent } from '../apps/server/channels.ts'
import { ChatConnections } from '../apps/server/chat.ts'
import { botUrl, promptFor, parseDraft, draftFromIntake } from '../apps/server/bot.ts'
import { fixture, sampleBrief, testKey } from './fixtures.ts'
import { receive } from '../apps/server/intake.ts'
import { Problem } from '../apps/server/errors.ts'

test('signed GitHub issues use the original bytes and configured repository, never arbitrary destinations', () => {
  const key = testKey('SIGN')
  const body = Buffer.from(
    JSON.stringify(
      {
        action: 'opened',
        issue: { number: 54, title: 'Export', body: 'Please', user: { login: 'Chris' } },
        repository: { full_name: 'org/repo' },
      },
      null,
      2,
    ),
  )
  const signature = 'sha256=' + createHmac('sha256', key).update(body).digest('hex')
  assert.throws(() => github(body, key, undefined, 'issues', 'org/repo'), Problem)
  assert.throws(
    () => github(Buffer.concat([body, Buffer.from(' ')]), key, signature, 'issues', 'org/repo'),
    Problem,
  )
  assert.throws(() => github(body, key, signature, 'issues', 'other/repo'), Problem)
  const result = github(body, key, signature, 'issues', 'org/repo')
  assert.equal(result?.externalId, 'org/repo#54')
  assert.equal(result?.url, 'https://github.com/org/repo/issues/54')
  assert.equal(github(body, key, signature, 'ping', 'org/repo'), null)
})

test('official message shapes restrict conversations, robots and content types', async (t) => {
  const { store, config } = fixture(t)
  const chat = new ChatConnections()
  await chat.start(config, store)
  assert.equal(chat.status('ONE', 'feishu'), 'disabled')
  assert.equal(chat.status('ONE', 'dingtalk'), 'disabled')
  await chat.close()
  const lark = {
    sender: { sender_type: 'user', sender_id: { open_id: 'ou_1' } },
    message: {
      chat_id: 'a',
      message_id: 'm01',
      message_type: 'text',
      content: '{"text":"导出订单"}',
    },
  }
  const ding = {
    msgId: 'd1',
    msgtype: 'text',
    conversationId: 'b',
    senderNick: 'B',
    text: { content: '后台下载' },
    sessionWebhook: 'secret',
  }
  assert.equal(feishu(lark, ['a'])?.text, '导出订单')
  assert.equal(feishu(lark, ['x']), null)
  assert.equal(feishu({ ...lark, sender: { ...lark.sender, sender_type: 'app' } }, ['a']), null)
  assert.equal(dingtalk(ding, ['b'])?.text, '后台下载')
  assert.equal(dingtalk(ding, ['a']), null)
  assert.equal(dingtalk({ ...ding, msgtype: 'image' }, ['b']), null)
  assert.doesNotMatch(JSON.stringify(dingtalk(ding, ['b'])), /secret/)
  const event = {
    specversion: '1.0',
    type: 'io.vibeone.intake.requested',
    source: 'urn:desk',
    id: 'abcd',
    data: { author: 'B', text: 'help' },
  }
  assert.equal(cloudEvent(event).source, 'cloudevents')
  assert.throws(() => cloudEvent({ ...event, type: 'run.queue' }))
  assert.throws(() => cloudEvent({ ...event, data: { ...event.data, url: 'javascript:alert(1)' } }))
})

test('intake bot only transmits selected text to a fixed cloud, validates answers and does not mutate the requirement', async (t) => {
  const { store, member, config, project } = fixture(t, {
    bot: { provider: 'ark', key: 'ARK_SECRET', model: 'endpoint' },
  })
  const item = store.atomic(() =>
    receive(store, 'ONE', {
      source: 'feishu',
      externalId: 'external-id',
      author: 'private name',
      origin: 'private chat',
      text: '导出需求',
    }),
  )
  const ctx = { store, project, member: member('product') }
  const body = { items: [item.id] }
  await assert.rejects(
    draftFromIntake({ ...ctx, member: member('developer') }, config, body),
    Problem,
  )
  const input = promptFor(
    project.bot!,
    store.list('ONE', 'intake').map((i) => i.text),
  )
  assert.doesNotMatch(JSON.stringify(input), /private|external-id|ARK_SECRET|tools/)
  assert.equal(
    botUrl({
      provider: 'bailian',
      workspace: 'ws-1',
      region: 'cn-beijing',
      model: 'qwen',
      key: 'KEY',
    }),
    'https://ws-1.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions',
  )
  const { title, description, criteria } = sampleBrief
  const draft = { title, description, criteria, questions: ['多久生成完成？'] }
  const result = { choices: [{ message: { content: JSON.stringify(draft) } }] }
  assert.deepEqual(parseDraft(result), draft)
  assert.throws(() => parseDraft({ choices: [{ message: { content: '{"tools":[]}' } }] }))
  const stub = t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.equal(url, 'https://ark.cn-beijing.volces.com/api/v3/chat/completions')
    assert.equal(options.redirect, 'error')
    assert.deepEqual(JSON.parse(String(options.body)), input)
    return Response.json(result)
  })
  assert.deepEqual(await draftFromIntake(ctx, config, body), draft)
  assert.equal(stub.mock.callCount(), 1)
  assert.equal(store.count('ONE', 'intake', 'pending'), 1)
  assert.equal(store.count('ONE', 'requirement'), 0)
  assert.equal(store.count('ONE', 'run'), 0)
  stub.mock.mockImplementation(async () => new Response('internal secret', { status: 500 }))
  await assert.rejects(
    draftFromIntake(ctx, config, body),
    (e) => e instanceof Problem && !e.message.includes('secret'),
  )
})
