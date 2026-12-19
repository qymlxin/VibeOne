import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import { loadConfig } from '../apps/server/config.ts'
import { checkJiraSample, jiraIssue } from '../apps/server/jira.ts'
import { Store } from '../apps/server/store.ts'
import { createServer } from '../apps/server/server.ts'
import { pluginGroups } from '../packages/contracts/catalog.ts'
import { contracts } from '../scripts/contracts.ts'
import { settings, testKey } from './fixtures.ts'

const link = {
  site: 'https://example.atlassian.net',
  projectId: '10007',
  projectKey: 'SHOP',
  label: 'delivery',
  secret: 'JIRA_HOOK_ONE',
}
const marker = 'sensitive-3206'
function sample(security: unknown, fields: object = {}, issue: object = {}) {
  const original = JSON.parse(
    readFileSync(new URL('../deploy/examples/jira.json', import.meta.url), 'utf8'),
  )
  return {
    ...original,
    issue: {
      ...original.issue,
      ...issue,
      fields: { ...original.issue.fields, summary: marker, security, ...fields },
    },
  }
}
async function setup(t: TestContext) {
  const { users, projects } = settings()
  const members = projects[0]!.members
  const config = loadConfig(
    {
      users,
      projects: [
        {
          id: 'ONE',
          name: 'One',
          intakeKey: 'JIRA_ROUTED_INPUT',
          members,
          subscriptions: [
            {
              id: 'all',
              name: 'Triggers',
              events: pluginGroups,
              url: 'https://test.invalid/receiver',
              signingKey: 'SUBSCRIPTION_KEY',
            },
          ],
          jira: {
            ...link,
            feedback: { token: 'JIRA_FEEDBACK', cloudId: 'ab3e6561-07c5-4146-9d03-1b01e44703d0' },
          },
        },
        { id: 'TWO', name: 'Two', members, jira: { ...link, secret: 'JIRA_HOOK_TWO' } },
      ],
    },
    testKey,
  )
  const store = new Store(':memory:')
  let attempts = 0
  const deny = async () => {
    attempts++
    throw Error('Unexpected external traffic')
  }
  const server = await createServer({
    store,
    config,
    origin: 'https://work.example',
    feedbackHttp: deny,
    draftHttp: deny,
    mergeHttp: deny,
    gitlabReadHttp: deny,
  })
  t.after(async () => {
    await server.close()
    store.close()
  })
  const send = (body: object, project = 'ONE', secret = link.secret) => {
    const payload = JSON.stringify(body, null, 2)
    const signature =
      'sha256=' + createHmac('sha256', testKey(secret)).update(payload).digest('hex')
    return server.inject({
      method: 'POST',
      url: '/api/hooks/' + project + '/jira',
      headers: {
        host: 'work.example',
        'content-type': 'application/json',
        'x-hub-signature': signature,
      },
      payload,
    })
  }
  function untouched() {
    for (const project of ['ONE', 'TWO']) {
      assert.deepEqual(store.history(project), [])
      for (const kind of [
        'intake',
        'replyAddress',
        'replyThread',
        'sourceReply',
        'requirement',
        'run',
        'delivery',
        'feedback',
      ] as const)
        assert.equal(store.count(project, kind), 0, kind)
    }
    assert.equal(attempts, 0)
  }
  return { server, store, send, untouched, attempts: () => attempts }
}

test('a missing security field is actionable only after signature, site, immutable identity and label checks', async (t) => {
  const { send, untouched } = await setup(t)
  const missing = sample(undefined, { description: { malformed: marker } })
  assert.equal((await send(missing, 'TWO')).statusCode, 401)
  assert.equal((await send(missing, 'ONE', 'JIRA_HOOK_TWO')).statusCode, 401)
  for (const event of [
    sample(undefined, {}, { self: 'https://other.atlassian.net/rest/api/2/issue/10317' }),
    sample(undefined, {}, { id: '445' }),
    sample(undefined, {}, { key: 'OTHER-217' }),
    sample(undefined, { project: { key: 'SHOP', id: '22' } }),
  ])
    assert.equal((await send(event)).statusCode, 403)
  assert.deepEqual((await send(sample(undefined, { labels: ['unrelated'] }))).json(), {
    ignored: true,
  })
  for (const event of [missing, sample(undefined)]) {
    const reply = await send(event)
    assert.equal(reply.statusCode, 422)
    assert.equal(reply.json().code, 'jira_security_missing')
    assert.match(reply.json().message, /issue\.fields\.security/)
    assert.doesNotMatch(reply.body, /sensitive|example|SHOP|10317|JIRA_HOOK|test-only|叶筱/)
  }
  untouched()
})

test('restricted or malformed levels and all Jira comment events remain inert even with manual feedback enabled', async (t) => {
  const { send, untouched } = await setup(t)
  const restricted = [false, 0, [], {}, '', { id: '431', name: marker }, 'null']
  for (const level of restricted) {
    assert.deepEqual((await send(sample(level))).json(), { ignored: true })
  }
  for (const webhookEvent of [
    'comment_created',
    'comment_updated',
    'comment_deleted',
    'jira:issue_updated',
  ]) {
    for (const comment of [
      { jsdPublic: true },
      { jsdPublic: false },
      { visibility: { type: 'role', value: marker } },
      { parentId: '101' },
    ]) {
      const res = await send({
        ...sample(null),
        webhookEvent,
        comment: { ...comment, body: marker, id: '17', author: { accountId: marker } },
      })
      assert.deepEqual(res.json(), { ignored: true })
    }
  }
  untouched()
})

test('only explicit null admits a matching issue, preserving first receipt and isolation across upgrades and replays', async (t) => {
  const { send, store, untouched, attempts } = await setup(t)
  const event = sample(null, { summary: 'Approved issue' })
  assert.equal((await send(sample(undefined))).statusCode, 422)
  untouched()
  const { id, duplicate } = (await send(event)).json()
  assert.equal(duplicate, false)
  const original = store.get('ONE', 'intake', id)
  const before = store.history('ONE')
  assert.equal(original.text.startsWith('Approved issue'), true)
  assert.equal((await send(sample(undefined))).statusCode, 422)
  assert.deepEqual(
    (
      await send({
        ...event,
        webhookEvent: 'comment_created',
        comment: { id: '99', body: marker, jsdPublic: true },
      })
    ).json(),
    { ignored: true },
  )
  assert.deepEqual((await send(sample(null))).json(), { id, duplicate: true })
  assert.deepEqual(store.get('ONE', 'intake', id), original)
  assert.deepEqual(store.history('ONE'), before)
  assert.equal(store.count('ONE', 'replyAddress'), 1)
  assert.equal(store.count('ONE', 'sourceReply'), 0)
  assert.equal(store.count('ONE', 'feedback'), 0)
  assert.equal(store.count('ONE', 'run'), 0)
  assert.equal(store.count('TWO', 'intake'), 0)
  assert.equal(attempts(), 0)
})

test('sample classification returns no text or identity and the published creation schema requires an explicit null', () => {
  const classify = (value: object) => checkJiraSample(Buffer.from(JSON.stringify(value)), link)
  assert.equal(classify(sample(undefined)), 'security_missing')
  assert.equal(classify(sample({ id: '14' })), 'restricted')
  assert.equal(classify(sample(null)), 'compatible')
  assert.equal(classify(sample(null, { labels: [] })), 'label_missing')
  assert.equal(classify(sample(null, {}, { id: '1' })), 'outside_scope')
  assert.equal(classify({ ...sample(null), webhookEvent: 'comment_created' }), 'other_event')
  assert.equal(classify(sample(null, { summary: '' })), 'invalid_event')
  assert.equal(checkJiraSample(Buffer.from([255]), link), 'invalid_event')
  assert.equal(jiraIssue.safeParse(sample(null)).success, true)
  assert.equal(jiraIssue.safeParse(sample(undefined)).success, false)
  assert.equal(jiraIssue.safeParse(sample({ id: '14' })).success, false)
  const api = contracts('test')['openapi.json']
  const schema = JSON.parse(JSON.stringify(api.components.schemas.JiraCreated))
  const fields = schema.properties.issue.properties.fields
  assert.ok(fields.required.includes('security'))
  assert.equal(fields.properties.security.type, 'null')
  const route = Object.keys(api.paths).find((key) => key.endsWith('/jira'))!
  assert.match(JSON.stringify(api.paths[route]), /jira_security_missing/)
})

test('separately authorized CloudEvents and human intake can restore approved excerpts without acquiring the Jira binding', async (t) => {
  const { server, store, send, attempts } = await setup(t)
  assert.equal((await send(sample(undefined))).statusCode, 422)
  const event = {
    specversion: '1.0',
    type: 'io.vibeone.intake.requested',
    source: 'urn:helpdesk:approved',
    id: 'export-219',
    data: {
      author: 'Support',
      origin: 'Review 219',
      text: 'Approved refund fields',
      url: link.site + '/browse/SHOP-217',
    },
  }
  const submit = (credential: string) =>
    server.inject({
      method: 'POST',
      url: '/api/hooks/ONE/intake',
      headers: {
        host: 'work.example',
        authorization: 'Bearer ' + testKey(credential),
        'content-type': 'application/cloudevents+json',
      },
      payload: JSON.stringify(event),
    })
  for (const invalid of [link.secret, 'JIRA_FEEDBACK', 'USER_PRODUCT']) {
    assert.equal((await submit(invalid)).statusCode, 401)
  }
  const routed = await submit('JIRA_ROUTED_INPUT')
  assert.equal(routed.statusCode, 200)
  const first = routed.json()
  assert.equal(first.duplicate, false)
  assert.deepEqual((await submit('JIRA_ROUTED_INPUT')).json(), { id: first.id, duplicate: true })
  const capture = () =>
    server.inject({
      method: 'POST',
      url: '/api/projects/ONE/commands',
      headers: {
        host: 'work.example',
        authorization: 'Bearer ' + testKey('USER_PRODUCT'),
        'idempotency-key': 'manual-approval-220',
      },
      payload: { type: 'intake.add', text: 'Approved separate request', origin: 'Review 220' },
    })
  const manual = await capture()
  assert.equal(manual.statusCode, 200)
  assert.deepEqual((await capture()).json(), manual.json())
  const items = store.list('ONE', 'intake')
  assert.deepEqual(items.map((e) => e.source).sort(), ['cloudevents', 'manual'])
  assert.doesNotMatch(JSON.stringify(items), /sensitive-3206|JIRA_ROUTED_INPUT|JIRA_HOOK_ONE/)
  assert.equal(store.count('ONE', 'replyAddress'), 0)
  assert.equal(store.count('ONE', 'replyThread'), 0)
  assert.equal(store.count('ONE', 'feedback'), 0)
  assert.equal(store.count('ONE', 'requirement'), 0)
  assert.equal(store.count('ONE', 'run'), 0)
  assert.equal(attempts(), 0)
})
