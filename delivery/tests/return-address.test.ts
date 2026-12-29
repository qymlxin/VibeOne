import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { fixture, testKey } from './fixtures.ts'
import { dingtalk, feishu } from '../apps/server/channels.ts'
import { receive } from '../apps/server/intake.ts'
import { receiveVerified, replyAddress } from '../apps/server/return-address.ts'
import { createServer } from '../apps/server/server.ts'
import { loadConfig } from '../apps/server/config.ts'
import { settings } from './fixtures.ts'
const chat = {
  appId: 'app1',
  secret: 'CHAT_SECRET',
  conversations: ['allow', 'only_receive'],
  feedback: { conversations: ['allow'], robotCode: 'robot' },
}
const ding = {
  msgId: 'm',
  conversationType: '2',
  robotCode: 'robot',
  conversationId: 'allow',
  conversationTitle: 'Group',
  msgtype: 'text',
  senderNick: 'Person',
  text: { content: 'Help!' },
  sessionWebhook: 'ignored',
}
const github = {
  repository: 'org/repo',
  secret: 'ISSUE_SIGNATURE',
  feedback: { token: 'POST_SERVICE' },
}
test('an authenticated group stores a private binding that does not follow changed roles, applications, or consent', (t) => {
  const { store, project } = fixture(t, {
    dingtalk: chat,
    feishu: { ...chat, secret: 'LARK_SECRET', feedback: { conversations: ['allow'] } },
  })
  const incoming = dingtalk(ding, chat.conversations)!
  const first = store.atomic(() => receiveVerified(store, project, incoming))
  const entry = store.get('ONE', 'intake', first.id)
  assert.doesNotMatch(JSON.stringify(entry), /allow|sessionWebhook|robotCode/)
  assert.equal(replyAddress(store, project, entry), undefined)
  const linked = { ...entry, state: 'linked' as const, requirement: 'ONE-1' }
  assert.equal(replyAddress(store, project, linked)?.address, 'allow')
  assert.equal(replyAddress(store, { ...project, id: 'TWO' }, linked), undefined)
  for (const change of [
    { appId: 'new' },
    { feedback: undefined },
    { feedback: { conversations: ['only_receive'], robotCode: 'robot' } },
  ]) {
    assert.equal(
      replyAddress(store, { ...project, dingtalk: { ...chat, ...change } }, linked),
      undefined,
    )
  }
  for (const [i, patch] of [
    { robotCode: 'wrong' },
    { conversationType: '1' },
    { conversationId: 'only_receive' },
  ].entries()) {
    const entry = dingtalk({ ...ding, ...patch, msgId: 'd' + i }, chat.conversations)!
    const item = store.atomic(() => receiveVerified(store, project, entry))
    assert.equal(store.find('ONE', 'replyAddress', item.id), undefined)
  }
  const item = feishu(
    {
      sender: { sender_type: 'user', sender_id: { open_id: 'person' } },
      message: {
        message_id: 'om_msg',
        chat_id: 'allow',
        message_type: 'text',
        content: '{"text":"Support"}',
      },
    },
    ['allow'],
  )!
  const plain = store.atomic(() => receive(store, 'ONE', item))
  assert.equal(store.atomic(() => receiveVerified(store, project, item)).duplicate, true)
  assert.equal(store.find('ONE', 'replyAddress', plain.id), undefined)
  const fresh = store.atomic(() =>
    receiveVerified(store, project, { ...item, externalId: 'om_next' }),
  )
  assert.equal(store.get('ONE', 'replyAddress', fresh.id).objectId, 'om_next')
})
test('only a signed repository webhook with a stable remote issue can create a return address', async (t) => {
  const { store, config, project } = fixture(t, { github })
  const app = await createServer({ store, config, origin: 'https://work.example' })
  t.after(() => app.close())
  const payload = JSON.stringify({
    action: 'opened',
    repository: { full_name: 'org/repo' },
    issue: { number: 34, id: 7721, title: 'Title', body: 'Private', user: { login: 'person' } },
  })
  const submit = (secret: string) =>
    app.inject({
      url: '/api/hooks/ONE/github',
      method: 'POST',
      payload,
      headers: {
        host: 'work.example',
        'content-type': 'application/json',
        'x-github-event': 'issues',
        'x-hub-signature-256':
          'sha256=' + createHmac('sha256', secret).update(payload).digest('hex'),
      },
    })
  assert.equal((await submit('wrong')).statusCode, 401)
  assert.equal(store.count('ONE', 'replyAddress'), 0)
  const response = await submit(testKey('ISSUE_SIGNATURE'))
  assert.equal(response.statusCode, 200)
  const { id } = response.json()
  const original = store.get('ONE', 'intake', id)
  assert.doesNotMatch(JSON.stringify(original), /objectId|POST_SERVICE/)
  const linked = { ...original, state: 'linked' as const, requirement: 'ONE-1' }
  assert.equal(replyAddress(store, project, linked)?.objectId, '7721')
  assert.equal(
    replyAddress(store, { ...project, github: { ...github, repository: 'org/other' } }, linked),
    undefined,
  )
  assert.equal(
    replyAddress(store, project, { ...linked, url: 'https://other.example/issue' }),
    undefined,
  )
})
test('receipt tokens cannot alias application keys and outbound chats must be a subset', () => {
  const data = settings()
  Object.assign(data.projects[0]!, { github, dingtalk: { ...chat, secret: 'POST_SERVICE' } })
  assert.throws(() => loadConfig(data, testKey), /dedicated/)
  Object.assign(data.projects[0]!, { dingtalk: { ...chat, conversations: ['other'] } })
  assert.throws(() => loadConfig(data, testKey), /authorized incoming/)
})
