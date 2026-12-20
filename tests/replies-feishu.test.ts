import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { EventDispatcher, LoggerLevel } from '@larksuiteoapi/node-sdk'
import { fixture } from './fixtures.ts'
import { feishuDelivery } from '../apps/server/channels.ts'
import { sourceReplies } from '../apps/server/source-replies.ts'
import { receiveChat } from '../apps/server/chat.ts'

const first = {
  message_id: 'om_first',
  chat_id: 'chat_a',
  message_type: 'text',
  create_time: '1797870720000',
  content: JSON.stringify({ text: 'Original message' }),
}
const reply = {
  ...first,
  message_id: 'om_second',
  root_id: 'om_first',
  parent_id: 'om_first',
  content: JSON.stringify({ text: 'A human response' }),
}
function setup(t: TestContext) {
  const { project, store } = fixture(t, {
    feishu: {
      appId: 'app_one',
      secret: 'FEISHU_APP',
      conversations: ['chat_a', 'chat_b', 'chat_c'],
      replies: { conversations: ['chat_a', 'chat_b'] },
    },
  })
  const link = project.feishu!
  function send(
    message: object,
    open_id = 'ou_original',
    app_id = 'app_one',
    sender_type = 'user',
  ) {
    const event = { app_id, sender: { sender_id: { open_id }, sender_type }, message }
    return receiveChat(store, project, feishuDelivery(event, link))
  }
  return { store, project, link, send }
}

test('the official Feishu event dispatcher preserves the authenticated app, root and human identity', async (t) => {
  const { store, project, link } = setup(t)
  const dispatcher = new EventDispatcher({ loggerLevel: LoggerLevel.fatal }).register({
    'im.message.receive_v1': async (data) => {
      receiveChat(store, project, feishuDelivery(data, link))
    },
  })
  const send = (message: typeof first) =>
    dispatcher.invoke({
      schema: '2.0',
      header: {
        event_type: 'im.message.receive_v1',
        event_id: 'synthetic-' + message.message_id,
        app_id: link.appId,
      },
      event: { sender: { sender_id: { open_id: 'ou_original' }, sender_type: 'user' }, message },
    })
  await send(first)
  await send(reply)
  await send(reply)
  const nested = { ...reply, message_id: 'om_third', parent_id: reply.message_id }
  await send(nested)
  assert.equal(store.count('ONE', 'intake'), 1)
  const [origin] = store.list('ONE', 'intake')
  assert.equal(store.count('ONE', 'replyAddress'), 0)
  assert.equal(store.count('ONE', 'replyThread'), 1)
  const items = store.list('ONE', 'sourceReply')
  assert.equal(items.length, 2)
  assert.deepEqual(items.map((r) => r.externalId).sort(), ['om_second', 'om_third'])
  assert.ok(
    items.every(
      (r) => r.resource === origin?.id && r.status === 'pending' && r.text === 'A human response',
    ),
  )
  const member = project.members.find((m) => m.id === 'product')!
  const page = sourceReplies({ store, project, member }, {})
  assert.equal(page.items.length, 2)
  assert.ok(
    page.items.every(
      (row) =>
        row.author === '原消息发送人' &&
        row.source === '原消息回复' &&
        !row.url &&
        row.original === 'Original message',
    ),
  )
  assert.doesNotMatch(
    JSON.stringify(page),
    /ou_original|chat_a|app_one|om_first|open_id|om_second|om_third/,
  )
  assert.equal(store.count('ONE', 'feedback'), 0)
})

test('replies require the same human, authenticated app, scope and root without intake fallback', (t) => {
  const { store, send, link } = setup(t)
  assert.equal(send(reply), undefined)
  send(first)
  assert.equal(send(reply, 'ou_other'), undefined)
  assert.equal(send(reply, 'ou_original', 'wrong'), undefined)
  assert.equal(send(reply, 'ou_original', ''), undefined)
  assert.equal(send(reply, 'ou_original', 'app_one', 'app'), undefined)
  for (const patch of [
    { root_id: 'om_other' },
    { root_id: '' },
    { parent_id: undefined },
    { parent_id: reply.message_id },
    { chat_id: 'chat_b' },
    { chat_id: 'not_allowed' },
    { message_type: 'image' },
    { create_time: 'wrong' },
    { content: JSON.stringify({ text: '【VibeOne · ONE-28】状态更新' }) },
    { content: JSON.stringify({ text: 'a'.repeat(12001) }) },
  ])
    assert.equal(send({ ...reply, ...patch }), undefined)
  link.appId = 'changed'
  assert.equal(send(reply, 'ou_original', 'changed'), undefined)
  assert.equal(store.count('ONE', 'intake'), 1)
  assert.equal(store.count('ONE', 'sourceReply'), 0)
})

test('a policy change cannot turn retries into new intake or turn ordinary messages into a historical reply', (t) => {
  const { store, send, link } = setup(t)
  send(first)
  const received = send(reply)
  assert.equal(received?.duplicate, false)
  link.replies = undefined
  assert.deepEqual(send(reply), { id: received!.id, duplicate: true })
  const ordinary = { ...reply, message_id: 'om_ordinary' }
  assert.equal(send(ordinary)?.duplicate, false)
  link.replies = { conversations: ['chat_a', 'chat_b'] }
  assert.equal(send(ordinary), undefined)
  assert.equal(send({ ...reply, message_id: 'om_outside', chat_id: 'chat_c' })?.duplicate, false)
  assert.equal(store.count('ONE', 'intake'), 3)
  assert.equal(store.count('ONE', 'sourceReply'), 1)
})
