import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { settings, testKey } from './fixtures.ts'
import { loadConfig } from '../apps/server/config.ts'
import { identity } from '../apps/server/return-address.ts'
import { poster, type PostRequest } from '../apps/server/feedback-post.ts'
import { feedbackProviders, type FeedbackProvider } from '../packages/contracts/feedback.ts'
const cloudId = randomUUID()
const data = settings()
const app = {
  appId: 'app',
  secret: 'FEISHU',
  conversations: ['chat'],
  feedback: { conversations: ['chat'] },
}
Object.assign(data.projects[0]!, {
  github: { repository: 'Org/Shop', secret: 'GH_SIGN', feedback: { token: 'GH_COMMENT' } },
  gitlab: {
    projectUrl: 'https://code.example/org/shop',
    projectId: 12,
    secret: 'GL_SIGN',
    feedback: { token: 'GL_COMMENT' },
  },
  jira: {
    projectId: '1001',
    site: 'https://shop.atlassian.net',
    projectKey: 'SHOP',
    label: 'ready',
    secret: 'JIRA_SIGN',
    feedback: { token: 'JIRA_COMMENT', cloudId },
  },
  feishu: app,
  dingtalk: { ...app, secret: 'DING', feedback: { ...app.feedback, robotCode: 'code' } },
})
const cfg = loadConfig(data, (key) =>
  key === 'GL_SIGN' ? 'whsec_' + Buffer.alloc(32, 2).toString('base64') : testKey(key),
)
const project = cfg.projects[0]!
const gh = 'https://api.github.com/repos/Org/Shop/issues/17'
const gl = 'https://code.example/api/v4/projects/12/issues/17'
const jira = 'https://api.atlassian.com/ex/jira/' + cloudId + '/rest/api/3'
const fs = 'https://open.feishu.cn/open-apis'
const ding = 'https://api.dingtalk.com/v1.0'
const issue = {
  id: 42,
  number: 17,
  html_url: 'https://github.com/Org/Shop/issues/17',
  locked: false,
}
const note = {
  id: 42,
  iid: 17,
  project_id: 12,
  web_url: 'https://code.example/org/shop/-/issues/17',
  confidential: false,
}
const info = { baseUrl: 'https://shop.atlassian.net' }
const jiraIssue = {
  id: '42',
  key: 'SHOP-17',
  fields: { project: { id: '1001', key: 'SHOP' }, labels: ['ready'], security: null },
}
const message = '【VibeOne · ONE-1】当前进展。',
  request = randomUUID()
function input(provider: FeedbackProvider): PostRequest {
  return {
    project,
    message,
    request,
    current: () => true,
    route: {
      id: 'bound',
      version: 1,
      createdAt: '',
      updatedAt: '',
      authority: identity(project, provider)!,
      provider,
      address:
        provider === 'feishu' || provider === 'dingtalk'
          ? 'chat'
          : provider === 'jira'
            ? '42'
            : '17',
      objectId: provider === 'feishu' ? 'om_1' : '42',
    },
  }
}
function transport(replies: unknown[]) {
  const calls: { url: string; headers: Headers; body?: unknown; redirect?: string }[] = []
  const send: typeof fetch = async (url, init) => {
    calls.push({
      url: String(url),
      headers: new Headers(init?.headers),
      redirect: init?.redirect,
      body: init?.body ? JSON.parse(String(init?.body)) : undefined,
    })
    const reply = replies.shift()
    if (reply instanceof Error || reply === undefined) throw Error('private transport diagnostic')
    if (reply instanceof Response) return reply
    return Response.json(reply)
  }
  return { calls, post: poster(cfg, send) }
}
test('official API formats use the verified issue or conversation and require a typed acceptance reference', async () => {
  const routes = {
    github: {
      urls: [gh, gh + '/comments'],
      replies: [issue, { id: 99, issue_url: gh }],
      auth: ['authorization', 'Bearer ' + testKey('GH_COMMENT')],
      body: { body: message },
    },
    gitlab: {
      urls: [gl, gl + '/notes'],
      replies: [note, { id: 99, noteable_id: 42, noteable_type: 'Issue' }],
      auth: ['private-token', testKey('GL_COMMENT')],
      body: { body: message },
    },
    jira: {
      urls: [
        jira + '/serverInfo',
        jira + '/issue/42?fields=project,security,labels',
        jira + '/issue/42/comment',
      ],
      replies: [info, jiraIssue, { id: '99' }],
      auth: ['authorization', 'Bearer ' + testKey('JIRA_COMMENT')],
      body: {
        body: {
          version: 1,
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: message }] }],
        },
      },
    },
    feishu: {
      urls: [fs + '/auth/v3/tenant_access_token/internal', fs + '/im/v1/messages/om_1/reply'],
      replies: [
        { code: 0, tenant_access_token: 'fs-token' },
        { code: 0, data: { message_id: '99', chat_id: 'chat' } },
      ],
      auth: ['authorization', 'Bearer fs-token'],
      body: { content: JSON.stringify({ text: message }), msg_type: 'text', uuid: request },
    },
    dingtalk: {
      urls: [ding + '/oauth2/accessToken', ding + '/robot/groupMessages/send'],
      replies: [{ accessToken: 'dt-token' }, { processQueryKey: '99' }],
      auth: ['x-acs-dingtalk-access-token', 'dt-token'],
      body: {
        openConversationId: 'chat',
        robotCode: 'code',
        msgKey: 'sampleText',
        msgParam: JSON.stringify({ content: message }),
      },
    },
  }
  for (const provider of feedbackProviders) {
    const expected = routes[provider]
    const { post, calls } = transport([...expected.replies])
    const result = await post(input(provider))
    assert.deepEqual(result, { state: 'accepted', reference: '99' }, provider)
    assert.deepEqual(
      calls.map((c) => c.url),
      expected.urls,
    )
    assert.ok(calls.every((c) => c.redirect === 'error'))
    const last = calls.at(-1)!
    assert.equal(last.headers.get(expected.auth[0]!), expected.auth[1])
    assert.deepEqual(last.body, expected.body)
    if (provider === 'feishu')
      assert.deepEqual(calls[0]!.body, { app_id: 'app', app_secret: testKey('FEISHU') })
    if (provider === 'dingtalk')
      assert.deepEqual(calls[0]!.body, { appKey: 'app', appSecret: testKey('DING') })
  }
})
test('no writes follow a moved, locked, unrelated or private issue, a configuration change, or stale review', async () => {
  const variants: [FeedbackProvider, unknown[]][] = [
    ['github', [{ ...issue, locked: true }]],
    ['github', [{ ...issue, id: 101 }]],
    ['github', [{ ...issue, pull_request: {} }]],
    ['github', [{ ...issue, html_url: 'https://github.com/other/shop/issues/17' }]],
    ['gitlab', [{ ...note, confidential: true }]],
    ['gitlab', [{ ...note, project_id: 91 }]],
    ['gitlab', [{ ...note, iid: 18 }]],
    ['jira', [{ baseUrl: 'https://other.atlassian.net' }]],
    ['jira', [info, { ...jiraIssue, fields: { ...jiraIssue.fields, security: { id: '2' } } }]],
    ['jira', [info, { ...jiraIssue, fields: { ...jiraIssue.fields, labels: [] } }]],
  ]
  for (const [provider, replies] of variants) {
    const { post, calls } = transport(replies)
    assert.equal((await post(input(provider))).state, 'rejected')
    assert.ok(calls.every((c) => c.body === undefined))
  }
  const { post, calls } = transport([issue])
  assert.equal((await post({ ...input('github'), current: () => false })).state, 'rejected')
  assert.equal(
    (await post({ ...input('github'), project: { ...project, github: undefined } })).state,
    'rejected',
  )
  assert.equal(calls.length, 1)
})
test('post-write timeout, unexpected response or server error requires reconciliation and never leaks diagnostics', async () => {
  for (const [value, state] of [
    [{}, 'unknown'],
    [new Error('private'), 'unknown'],
    [new Response('server failure', { status: 502 }), 'unknown'],
    [new Response('access denied', { status: 403 }), 'rejected'],
    [{ id: 1, issue_url: 'https://other.example' }, 'unknown'],
  ] as const) {
    const { post, calls } = transport([issue, value])
    const result = await post(input('github'))
    assert.equal(result.state, state)
    assert.doesNotMatch(JSON.stringify(result), /private|failure|denied|other/)
    assert.equal(calls.length, 2)
  }
})

test('only a direct Feishu text acknowledgement can identify a public question', async () => {
  const auth = { code: 0, tenant_access_token: 'feishu' }
  const data = {
    chat_id: 'chat',
    message_id: 'om_2',
    root_id: 'om_1',
    parent_id: 'om_1',
    msg_type: 'text',
    create_time: '1797600010000',
    sender: { sender_type: 'app', id_type: 'app_id', id: 'app' },
    body: { content: JSON.stringify({ text: message }) },
  }
  const task = { ...input('feishu'), question: true as const }
  const { post, calls } = transport([auth, { code: 0, data }])
  assert.deepEqual(await post(task), {
    state: 'accepted',
    reference: 'om_2',
    postedAt: new Date(1797600010000).toISOString(),
  })
  assert.equal(calls.length, 2)
  assert.equal(calls[1]?.url, fs + '/im/v1/messages/om_1/reply')
  assert.deepEqual(calls[1]?.body, {
    content: JSON.stringify({ text: message }),
    msg_type: 'text',
    uuid: request,
    reply_in_thread: false,
  })

  for (const patch of [
    { root_id: undefined },
    { parent_id: undefined },
    { parent_id: 'om_9' },
    { root_id: 'om_9' },
    { msg_type: 'post' },
    { create_time: 'invalid' },
    { thread_id: 'omt_topic' },
    { deleted: true },
    { updated: true },
    { sender: { sender_type: 'user' } },
    { sender: { sender_type: 'app', id_type: 'app_id', id: 'different' } },
    { body: { content: 'private malformed response' } },
    { body: { content: JSON.stringify({ text: 'altered' }) } },
  ]) {
    const { post } = transport([auth, { code: 0, data: { ...data, ...patch } }])
    assert.deepEqual(await post(task), { state: 'accepted', reference: 'om_2' })
  }
  for (const patch of [
    { chat_id: 'other' },
    { message_id: 'om_1' },
    { message_id: 'other' },
    { message_id: undefined },
  ]) {
    const { post } = transport([auth, { code: 0, data: { ...data, ...patch } }])
    assert.equal((await post(task)).state, 'unknown')
  }
  for (const other of [
    { ...task, current: () => false },
    { ...input('dingtalk'), question: true as const },
  ]) {
    const { post, calls } = transport([])
    assert.equal((await post(other)).state, 'rejected')
    assert.equal(calls.length, 0)
  }
  let valid = true
  const revoked = transport([auth, { code: 0, data }])
  assert.equal(
    (
      await revoked.post({
        ...task,
        current: () => {
          const old = valid
          valid = false
          return old
        },
      })
    ).state,
    'rejected',
  )
  assert.equal(revoked.calls.length, 1)
})
