import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { settings, sampleBrief, testKey } from './fixtures.ts'
import { ticketPreview, ticketHistory } from '../packages/contracts/ticket-imports.ts'
import { loadConfig } from '../apps/server/config.ts'
import { createServer } from '../apps/server/server.ts'
import { Store } from '../apps/server/store.ts'

const route = 'ticket-imports'
const preview = route + '/preview'
const one = {
  line: 2,
  system: '客服后台',
  ticket: '00007',
  title: '年度下载',
  body: '私有统计',
  author: '原作者',
}
const two = { line: 4, system: '客服后台', ticket: '00008', body: '审批' }
const payload = { rows: [one, two] }
async function appFixture(t: TestContext) {
  const { users, projects } = settings()
  const bot = {
    provider: 'enterprise',
    key: 'COMPANY_DRAFT',
    url: 'https://private.example/v1/intake-handoff',
  }
  const config = loadConfig(
    {
      users,
      projects: [
        { ...projects[0], bot },
        {
          id: 'TWO',
          name: 'Other',
          members: [{ id: 'admin', name: 'Other Admin', roles: ['admin'] }],
        },
      ],
    },
    testKey,
  )
  const store = new Store(':memory:')
  let outgoing = 0
  const block: typeof fetch = async () => {
    outgoing++
    throw Error('unexpected call')
  }
  const app = await createServer({
    store,
    config,
    origin: 'https://work.internal',
    draftHttp: block,
    feedbackHttp: block,
  })
  t.after(async () => {
    await app.close()
    store.close()
    assert.equal(outgoing, 0)
  })
  function call(
    path: string,
    body?: object,
    actor = 'USER_PRODUCT',
    project = 'ONE',
    key: string = randomUUID(),
  ) {
    return app.inject({
      url: '/api/projects/' + project + '/' + path,
      method: body ? 'POST' : 'GET',
      payload: body,
      headers: {
        host: 'work.internal',
        authorization: 'Bearer ' + testKey(actor),
        'idempotency-key': key,
      },
    })
  }
  async function prepare(data = payload) {
    const response = await call(preview, data)
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.headers['cache-control'], 'no-store')
    assert.doesNotMatch(response.body, /私有统计|原作者|客服后台/)
    const review = ticketPreview.parse(response.json())
    assert.ok(review.token)
    return { type: 'import.tickets', rows: data.rows, token: review.token }
  }
  return { app, store, call, prepare, config }
}
test('only authorized project people can preview, commit or inspect import receipts', async (t) => {
  const { app, store, config, call, prepare } = await appFixture(t)
  const input = await prepare()
  const paths: [[string, object], [string, object], [string, undefined]] = [
    [preview, payload],
    ['commands', input],
    [route, undefined],
  ]
  for (const [path, body] of paths) {
    for (const machine of ['INTAKE_KEY', 'RUNNER_KEY', 'ALERT_KEY', 'COMPANY_DRAFT', 'UNKNOWN'])
      assert.equal((await call(path, body, machine)).statusCode, 401)
    for (const person of ['USER_DEVELOPER', 'USER_OPERATOR', 'USER_VIEWER', 'USER_REVIEWER'])
      assert.equal((await call(path, body, person)).statusCode, 403)
    assert.equal((await call(path, body, 'USER_PRODUCT', 'TWO')).statusCode, 404)
  }
  const cross = await app.inject({
    method: 'POST',
    url: '/api/projects/ONE/' + preview,
    payload,
    headers: {
      host: 'work.internal',
      origin: 'https://elsewhere.example',
      authorization: 'Bearer ' + testKey('USER_PRODUCT'),
    },
  })
  assert.equal(cross.statusCode, 403)
  assert.equal((await call('commands', input, 'USER_ADMIN', 'TWO')).statusCode, 409)
  assert.equal((await call('commands', input, 'USER_ADMIN')).statusCode, 409)
  assert.equal((await call('commands', input, 'USER_PRODUCT', 'ONE', 'tiny')).statusCode, 400)
  assert.equal(store.count('ONE', 'intake'), 0)
  const key = randomUUID()
  const applied = await call('commands', input, 'USER_PRODUCT', 'ONE', key)
  assert.equal(applied.statusCode, 200)
  const replay = await call('commands', input, 'USER_PRODUCT', 'ONE', key)
  assert.deepEqual(replay.json(), applied.json())
  assert.equal(store.count('ONE', 'intake'), 2)
  const receipt = await call(route, undefined, 'USER_ADMIN')
  assert.doesNotMatch(receipt.body, /私有统计|原作者|客服后台/)
  assert.equal(ticketHistory.parse(receipt.json()).items[0]?.id, applied.json().id)
  assert.deepEqual((await call(route, undefined, 'USER_ADMIN', 'TWO')).json(), {
    items: [],
    total: 0,
    offset: 0,
  })
  config.projects[0]!.members.find((m) => m.id === 'product')!.roles = ['viewer']
  assert.equal((await call('commands', input, 'USER_PRODUCT', 'ONE', key)).statusCode, 403)
})
test('the import API accepts only bounded mapped JSON and never grants a chat identity', async (t) => {
  const { app, call, store } = await appFixture(t)
  const invalid = [
    { file: 'raw.csv', ...payload },
    { url: 'https://example.com/list.csv' },
    { rows: [] },
    { rows: [two, one] },
    ...[
      { id: 'identity' },
      { source: 'dingtalk' },
      { chat: { address: 'target' } },
      { conversation: '1'.repeat(64) },
      { replyAddress: 'reader' },
      { imported: { batch: randomUUID() } },
      { requirement: 'ONE-1' },
      { ticket: 42 },
      { url: 'https://github.com/org/repo/issues/1' },
      { line: 0 },
      { title: 'x'.repeat(181) },
      { state: 'linked' },
    ].map((extra) => ({ rows: [{ ...one, ...extra }] })),
    { rows: Array.from({ length: 201 }, (_, i) => ({ ...one, line: i + 2 })) },
    {
      rows: Array.from({ length: 20 }, (_, i) => ({
        ...one,
        line: i + 2,
        body: 'x'.repeat(23500),
      })),
    },
  ]
  for (const data of invalid) {
    const result = await call(preview, data)
    assert.equal(result.statusCode, 400, result.body)
    assert.doesNotMatch(result.body, /私有统计|客服后台|原作者|reader|https:/)
  }
  assert.equal(
    (await call(preview, { rows: [{ ...one, body: 'x'.repeat(512 * 1024) }] })).statusCode,
    413,
  )
  const file = await app.inject({
    method: 'POST',
    url: '/api/projects/ONE/' + preview,
    headers: {
      host: 'work.internal',
      authorization: 'Bearer ' + testKey('USER_ADMIN'),
      'content-type': 'text/csv',
    },
    payload: 'id,text\n01,secret',
  })
  assert.equal(file.statusCode, 415)
  assert.equal(
    (await call('commands', { type: 'intake.add', source: 'csv', text: 'forged' })).statusCode,
    400,
  )
  assert.equal((await call('commands', { type: 'import.tickets', ...payload })).statusCode, 400)
  for (const arg of ['offset=-1', 'offset=0.2', 'project=TWO', 'batch=' + randomUUID()])
    assert.equal((await call(route + '?' + arg)).statusCode, 400)
  assert.equal(store.count('ONE', 'intake'), 0)
  assert.equal(store.history('ONE').length, 0)
})
test('exact batch filters compose with search, scope and paging and never follow text matches', async (t) => {
  const { call, prepare } = await appFixture(t)
  const incoming = await prepare()
  const first = (await call('commands', incoming)).json().id
  const filter = 'queue?kind=intake&batch=' + first
  const next = await prepare({ rows: [one, { ...two, ticket: '00009', body: first }] })
  const second = (await call('commands', next)).json().id
  await call('commands', { type: 'intake.add', origin: '客服后台', text: first })
  assert.equal((await call('queue?kind=intake')).json().total, 4)
  assert.equal((await call('queue?kind=intake&source=csv')).json().total, 3)
  assert.equal((await call(filter)).json().total, 2)
  const page = (await call(filter + '&source=csv&scope=pending&limit=1&offset=1')).json()
  assert.equal(page.total, 2)
  assert.equal(page.items.length, 1)
  assert.equal(page.items[0].imported.batch, first)
  assert.equal(page.items[0].imported.line, 4)
  assert.equal((await call('queue?kind=intake&batch=' + second)).json().total, 1)
  assert.equal((await call(filter, undefined, 'USER_ADMIN', 'TWO')).json().total, 0)
  assert.equal((await call(filter + '&q=00007')).json().total, 1)
  const item = (await call(filter + '&q=' + encodeURIComponent('私有统计'))).json().items[0]
  const created = await call('commands', {
    type: 'requirement.create',
    value: sampleBrief,
    items: [item.id],
  })
  assert.equal(created.statusCode, 200)
  const detail = (await call('requirements/' + created.json().id)).json()
  assert.equal(detail.sources[0].imported.batch, first)
  assert.equal(detail.sources[0].source, 'csv')
  assert.equal((await call(filter + '&scope=pending')).json().total, 1)
  assert.equal((await call(filter + '&scope=linked')).json().total, 1)
  assert.deepEqual(
    (await call('requirements/' + created.json().id + '/feedback')).json().targets,
    [],
  )
  const repeats = (await call(preview, payload)).json()
  assert.equal(repeats.token, undefined)
  assert.equal(repeats.skipped, 2)
  assert.equal(repeats.items[0].existing.requirement, created.json().id)
  assert.equal((await call('commands', incoming)).statusCode, 409)
  for (const path of [
    filter + '&source=jira',
    filter + '&conversation=' + 'c'.repeat(64),
    'queue?kind=audit&batch=' + first,
    'queue?kind=intake&batch=bad-key',
  ])
    assert.equal((await call(path)).statusCode, 400)
})
