import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { jira } from '../apps/server/jira.ts'
import { Store } from '../apps/server/store.ts'
import { createServer } from '../apps/server/server.ts'
import { loadConfig } from '../apps/server/config.ts'
import { settings, testKey } from './fixtures.ts'

const binding = {
  secret: 'JIRA_INTAKE_KEY',
  site: 'https://example.atlassian.net',
  projectId: '10007',
  projectKey: 'SHOP',
  label: 'delivery',
}
const key = testKey(binding.secret)
const event = JSON.parse(
  readFileSync(new URL('../deploy/examples/jira.json', import.meta.url), 'utf8'),
)
const signed = (buffer: Buffer) =>
  'sha256=' + createHmac('sha256', key).update(buffer).digest('hex')
function body(fields: Record<string, unknown> = {}, issue: Record<string, unknown> = {}) {
  return {
    ...event,
    issue: { ...event.issue, ...issue, fields: { ...event.issue.fields, ...fields } },
  }
}
function parse(input: unknown) {
  const buffer = Buffer.from(JSON.stringify(input))
  return jira(buffer, signed(buffer), binding, key)
}
function config(patch: Record<string, unknown> = {}) {
  const cfg = settings()
  Object.assign(cfg.projects[0]!, { jira: { ...binding, ...patch } })
  return loadConfig(cfg, testKey)
}

test('Jira requires an explicit project, a canonical cloud site and its own credential', () => {
  assert.deepEqual(config().projects[0]?.jira, binding)
  assert(!JSON.stringify(config()).includes(key))
  for (const site of [
    'https://example.atlassian.net/',
    'http://example.atlassian.net',
    'https://example.atlassian.net@host',
    'https://example.atlassian.net:8443',
    'https://example.atlassian.net.attacker.test',
    'https://example.atlassian.net?q=1',
    'https://example.other.net',
    'https://-example.atlassian.net',
  ])
    assert.throws(() => config({ site }), /Invalid config/)
  for (const bad of [
    { projectKey: 'shop' },
    { projectId: 12 },
    { label: '' },
    { label: 'Delivery Label' },
    { secret: 'GITHUB_KEY' },
    { projectId: '0' },
  ])
    assert.throws(() => config(bad))
})

test('Jira verifies the original byte stream and requires matching signed origin, project and issue identity', () => {
  const bytes = Buffer.from(JSON.stringify(event, null, 2))
  const signature = signed(bytes)
  const result = jira(bytes, signature, binding, key)
  assert.equal(result?.origin, 'SHOP-217')
  assert.equal(result?.url, 'https://example.atlassian.net/browse/SHOP-217')
  assert.equal(result?.author, '叶筱')
  assert.equal(result?.text, event.issue.fields.summary + '\n\n' + event.issue.fields.description)
  assert.throws(() => jira(bytes, undefined, binding, key), /签名/)
  assert.throws(
    () => jira(Buffer.concat([bytes, Buffer.from('\n')]), signature, binding, key),
    /签名/,
  )
  assert.throws(() => jira(bytes, signature, binding, key + 'x'), /签名/)
  assert.throws(() => jira(bytes, signature.replace('sha256=', 'sha1='), binding, key), /签名/)
  assert.throws(() => jira(Buffer.from('{'), undefined, binding, key), /签名/)
  assert.throws(() => jira(Buffer.from('{'), signed(Buffer.from('{')), binding, key), SyntaxError)
  for (const self of [
    binding.site + '/rest/api/2/issue/123',
    event.issue.self + '?extra=1',
    event.issue.self.replace('example.', 'somewhere.'),
    event.issue.self.replace('https:', 'http:'),
  ])
    assert.throws(() => parse(body({}, { self })), /未授权/)
  for (const project of [
    { id: '10007', key: 'OTHER' },
    { id: '1234', key: 'SHOP' },
  ])
    assert.throws(() => parse(body({ project })), /未授权/)
  assert.throws(() => parse(body({}, { key: 'OTHER-217' })), /未授权/)
  assert.throws(() => parse(body({}, { key: 'SHOP-217/path' })))
  assert.equal(parse({ ...event, webhookEvent: 'jira:issue_updated' }), null)
  for (const fields of [
    { security: { id: '1' } },
    { security: false },
    { labels: null },
    { labels: [] },
    { labels: ['other'] },
    { labels: ['Delivery'] },
  ])
    assert.equal(parse(body(fields)), null)
})

test('Jira text extraction omits untrusted metadata, marks, cards, mentions, attachments and descriptions beyond the limit', () => {
  const paragraph = (content: unknown[]) => ({ type: 'paragraph', content })
  const text = (value: string) => ({
    type: 'text',
    text: value,
    marks: [{ type: 'link', attrs: { href: 'ignored' } }],
  })
  const document = (content: unknown[]) => ({ type: 'doc', version: 1, content })
  const description = document([
    paragraph([text('导出'), text('工作单'), { type: 'hardBreak' }, text('第一行')]),
    { type: 'bulletList', content: [{ type: 'listItem', content: [paragraph([text('第二行')])] }] },
    { type: 'media', attrs: { file: 'ignored' }, content: [text('ignored')] },
    { type: 'mention', attrs: { text: 'ignored' } },
    { type: 'inlineCard', attrs: { url: 'ignored' } },
  ])
  const input = body(
    { description, customfield_10000: 'ignored', attachment: [{ title: 'ignored' }] },
    { self: event.issue.self.replace('/2/', '/3/') },
  )
  const entry = parse({ ...input, user: { accountId: 'ignored', emailAddress: 'ignored' } })!
  assert.equal(entry.author, 'Jira')
  assert.equal(entry.text, event.issue.fields.summary + '\n\n导出工作单\n第一行\n第二行')
  assert.ok(!JSON.stringify(entry).includes('ignored'))
  assert.equal(parse(body({ description: null }))?.text, event.issue.fields.summary)
  assert.equal(parse(body({ description: '数据'.repeat(20000) }))!.text.length <= 24000, true)
  assert.throws(
    () => parse(body({ description: document(Array(6200).fill({ type: 'hardBreak' })) })),
    /节点过多/,
  )
  let nested = paragraph([text('too deep')])
  for (let i = 0; i < 22; i++) nested = paragraph([nested])
  assert.throws(() => parse(body({ description: document([nested]) })), /层级过深/)
})

test('the Jira endpoint records only the first approved ticket without granting any workflow rights', async (t) => {
  const store = new Store(':memory:')
  const host = 'shop.example'
  const server = await createServer({ store, config: config(), origin: 'https://' + host })
  t.after(async () => {
    await server.close()
    store.close()
  })
  function send(input: unknown, alter = false) {
    const payload = JSON.stringify(input, null, 2)
    return server.inject({
      method: 'POST',
      url: '/api/hooks/ONE/jira',
      headers: {
        host,
        'content-type': 'application/json',
        'x-hub-signature': signed(Buffer.from(payload)),
      },
      payload: payload + (alter ? ' ' : ''),
    })
  }
  assert.equal((await send(event, true)).statusCode, 401)
  assert.equal((await send(body({}, { key: 'OTHER-1' }))).statusCode, 403)
  for (const data of [
    body({ security: { level: 'hidden' } }),
    body({ labels: [] }),
    { webhookEvent: 'jira:issue_deleted' },
  ])
    assert.deepEqual((await send(data)).json(), { ignored: true })
  assert.equal(store.count('ONE', 'intake'), 0)
  const response = await send(event)
  assert.equal(response.statusCode, 200)
  const { id, duplicate } = response.json()
  assert.equal(duplicate, false)
  for (const next of [event, body({ summary: 'changed' }, { key: 'SHOP-9999' })])
    assert.deepEqual((await send(next)).json(), { id, duplicate: true })
  assert.equal(store.history('ONE').length, 1)
  assert.equal(store.count('ONE', 'intake'), 1)
  const ticket = store.get('ONE', 'intake', id)
  assert.equal(ticket.state, 'pending')
  assert.equal(ticket.origin, 'SHOP-217')
  assert.equal(store.count('ONE', 'requirement'), 0)
  assert.equal(store.count('ONE', 'run'), 0)
  const view = await server.inject({
    url: '/api/projects/ONE/workspace',
    headers: { host, authorization: 'Bearer ' + testKey('USER_VIEWER') },
  })
  assert.equal(view.statusCode, 200)
  const integration = view.json().integrations.find((i: { id: string }) => i.id === 'jira')
  assert.equal(integration.status, 'configured')
  assert.ok(integration.description.includes('SHOP'))
  for (const sensitive of [key, binding.secret, binding.site])
    assert.ok(!view.body.includes(sensitive))
})
