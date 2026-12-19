import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { fixture, sampleBrief, settings, testKey } from './fixtures.ts'
import { digest, loadConfig } from '../apps/server/config.ts'
import { receive } from '../apps/server/intake.ts'
import { createServer } from '../apps/server/server.ts'
import { intakeFormat } from '../packages/contracts/intake-drafts.ts'

const endpoint = 'https://private.example/v1/intake-handoff'
const bot = { provider: 'enterprise' as const, key: 'COMPANY_DRAFT', url: endpoint }
const draft = {
  title: '整理出的标题',
  description: '独立返回描述',
  criteria: ['显示可见范围'],
  questions: ['哪些角色需要权限？'],
}
const origin = 'https://workspace.example'

async function lab(
  t: TestContext,
  send: typeof fetch,
  patch: object = bot,
  texts = ['核对报表', '标明数据范围'],
) {
  const { config, store, project } = fixture(t, { bot: patch })
  const items = store.atomic(() =>
    texts.map(
      (text, i) =>
        receive(store, 'ONE', {
          source: 'jira',
          origin: 'private-channel',
          author: 'Private sender',
          text,
          url: 'https://source.example/private',
          externalId: 'ticket-' + i,
        }).id,
    ),
  )
  const app = await createServer({ config, store, origin, draftHttp: send })
  t.after(() => app.close())
  const call = (route: string, payload?: object, user = 'PRODUCT') =>
    app.inject({
      url: '/api/projects/ONE/' + route,
      method: payload ? 'POST' : 'GET',
      payload,
      headers: {
        host: 'workspace.example',
        authorization: 'Bearer ' + testKey('USER_' + user),
        'Idempotency-Key': randomUUID(),
      },
    })
  const ws = await call('workspace')
  assert.equal(ws.statusCode, 200)
  assert.doesNotMatch(ws.body, /intake-handoff|COMPANY_DRAFT|test-only/)
  const target = ws.json().draftTarget.revision
  const input = { items, target, request: randomUUID(), versions: [1, 1] }
  return { call, items, input, store, project }
}

test('company credentials are dedicated, scoped and never accepted as model settings', () => {
  const config = (change: object = {}) => {
    const fixture = settings()
    Object.assign(fixture.projects[0]!, { bot: { ...bot, ...change } })
    return fixture
  }
  assert.doesNotThrow(() => loadConfig(config(), testKey))
  for (const patch of [
    { model: 'not-allowed' },
    { url: 'https://service.example' },
    { url: 'http://127.0.0.1/v1/draft' },
    { url: 'https://team.example/draft?token=invalid' },
  ])
    assert.throws(() => loadConfig(config(patch), testKey), /config/)
  assert.throws(
    () => loadConfig(config(), (k) => (k === 'COMPANY_DRAFT' ? 'tiny' : testKey(k))),
    /token/,
  )
  assert.throws(
    () => loadConfig(config(), (k) => (k === 'COMPANY_DRAFT' ? testKey('USER_ADMIN') : testKey(k))),
    /dedicated/,
  )
})
test('the API sends only explicitly chosen text and preserves adopted evidence across human edits', async (t) => {
  let calls = 0
  const { call, input, project, store, items } = await lab(t, async (url, opts) => {
    calls++
    assert.equal(url, endpoint)
    assert.equal(
      new Headers(opts?.headers).get('authorization'),
      'Bearer ' + testKey('COMPANY_DRAFT'),
    )
    assert.equal(opts?.redirect, 'error')
    const body = JSON.parse(String(opts?.body))
    assert.deepEqual(body, {
      format: intakeFormat,
      request: input.request,
      messages: ['核对报表', '标明数据范围'],
    })
    return Response.json({ format: body.format, request: body.request, draft, references: [[2]] })
  })
  assert.ok(!(await call('workspace', undefined, 'VIEWER')).json().draftTarget)
  assert.equal((await call('draft', input, 'VIEWER')).statusCode, 403)
  assert.equal((await call('draft', { items })).statusCode, 422)
  assert.equal(
    (await call('draft', { ...input, url: 'https://wrong.example/draft' })).statusCode,
    400,
  )
  assert.equal((await call('draft', { ...input, versions: [1] })).statusCode, 400)
  assert.equal((await call('draft', { ...input, target: '4'.repeat(64) })).statusCode, 409)
  assert.equal(calls, 0)
  const res = await call('draft', input)
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().receipt.request, input.request)
  assert.deepEqual((await call('draft', input)).json(), res.json())
  assert.equal(calls, 1)
  assert.equal(store.count('ONE', 'run'), 0)
  assert.equal(store.count('ONE', 'requirement'), 0)
  const read = 'drafts/' + input.request
  assert.equal((await call('drafts', undefined, 'VIEWER')).statusCode, 403)
  assert.equal((await call(read, undefined, 'ADMIN')).statusCode, 404)
  assert.equal((await call('drafts')).json().items[0].title, draft.title)
  const privateCopy = await call(read)
  assert.equal(privateCopy.headers['cache-control'], 'no-store')
  assert.deepEqual(privateCopy.json().draft, res.json())
  assert.deepEqual(
    privateCopy.json().entries.map((e: { id: string }) => e.id),
    items,
  )
  assert.doesNotMatch(privateCopy.body, /private\.example|COMPANY_DRAFT|test-only-/)
  const create = await call('commands', {
    type: 'requirement.create',
    draft: input.request,
    items,
    value: sampleBrief,
  })
  assert.equal(create.statusCode, 200)
  const detail = await call('requirements/' + create.json().id, undefined, 'VIEWER')
  assert.equal(detail.json().intakeDraft, input.request)
  assert.equal(detail.json().item.title, sampleBrief.title)
  assert.ok(!detail.body.includes(draft.description))
  assert.equal((await call('drafts')).json().total, 0)
  assert.deepEqual((await call(read, undefined, 'VIEWER')).json().draft, res.json())
  const status = async () =>
    (await call('readiness', undefined, 'ADMIN'))
      .json()
      .checks.find((c: { id: string }) => c.id === 'drafts').status
  assert.equal(await status(), 'verified')
  project.bot = { ...bot, url: endpoint + '-changed' }
  assert.equal(await status(), 'pending')
})

test('simultaneous repeats and changed intake do not replay, retain sensitive results or link a source', async (t) => {
  let start!: () => void,
    release!: () => void,
    sent = 0
  const called = new Promise<void>((r) => (start = r)),
    wait = new Promise<void>((r) => (release = r))
  const { call, input, items, store } = await lab(t, async (_, opts) => {
    sent++
    start()
    await wait
    const { format, request } = JSON.parse(String(opts?.body))
    return Response.json({ format, request, draft })
  })
  const first = call('draft', input).then((response) => response)
  await called
  try {
    assert.equal((await call('draft', input)).statusCode, 409)
    assert.equal(
      (await call('commands', { type: 'intake.dismiss', items, reason: '另有合并' })).statusCode,
      200,
    )
  } finally {
    release()
  }
  assert.equal((await first).statusCode, 409)
  assert.equal(store.get('ONE', 'intakeDraft', input.request).result, undefined)
  assert.equal((await call('drafts')).json().items[0].state, 'outdated')
  assert.equal(sent, 1)
})
test('provider failures stay private and cannot trigger an implicit retry', async (t) => {
  let sent = 0
  const { call, input, store } = await lab(t, async () => {
    sent++
    return new Response('upstream_credential', { status: 403 })
  })
  const res = await call('draft', input)
  assert.equal(res.statusCode, 502)
  assert.doesNotMatch(
    res.body + JSON.stringify(store.history('ONE')),
    /upstream_credential|private.example/,
  )
  assert.equal((await call('draft', input)).statusCode, 409)
  assert.equal(sent, 1)
  assert.equal(store.count('ONE', 'intake', 'pending'), 2)
})
test('the reviewed flow retains cloud endpoint isolation and accepts an ordinary provider JSON response', async (t) => {
  const { call, input } = await lab(
    t,
    async (url, options) => {
      assert.equal(url, 'https://ark.cn-beijing.volces.com/api/v3/chat/completions')
      const body = JSON.parse(String(options?.body))
      assert.equal(body.model, 'sample')
      assert.deepEqual(JSON.parse(body.messages[1].content), ['核对报表', '标明数据范围'])
      return Response.json({ choices: [{ message: { content: JSON.stringify(draft) } }] })
    },
    { provider: 'ark', model: 'sample', key: 'ARK_SECRET' },
  )
  const result = await call('draft', input)
  assert.equal(result.statusCode, 200)
  assert.equal(result.json().receipt.provider, 'ark')
  assert.equal(result.json().receipt.references, undefined)
})

const clouds = [
  { provider: 'ark', model: 'text', key: 'ARK_SAMPLE' },
  {
    provider: 'bailian',
    model: 'text',
    key: 'BAILIAN_SAMPLE',
    workspace: 'ws-1',
    region: 'cn-beijing',
  },
]
const range = (start: number, end: number) => ({ start, end })
const rawMessages = [
  'LOCAL_PHONE_7\r\n导出🔒明细。LOCAL_CARD_9退款负数。',
  '只看本店。LOCAL_TRACE_3',
]
const clipped = ['〔已省略〕导出🔒明细。〔已省略〕退款负数。', '只看本店。〔已省略〕']
function evidence() {
  const retained = (index: number, value: string) => {
    const start = rawMessages[index]!.indexOf(value)
    assert.ok(start >= 0)
    return range(start, start + value.length)
  }
  return {
    ranges: [[retained(0, '导出🔒明细。'), retained(0, '退款负数。')], [retained(1, '只看本店。')]],
    sha256: digest(JSON.stringify(clipped)),
  }
}

for (const policy of [bot, ...clouds]) {
  test(
    policy.provider +
      ' receives only the exact excerpts, once, with local evidence after human adoption',
    async (t) => {
      const calls: string[] = []
      const { call, items, input, store } = await lab(
        t,
        async (url, opts) => {
          const payload = String(opts?.body)
          calls.push(payload)
          const body = JSON.parse(payload)
          if (policy.provider === 'enterprise') {
            assert.equal(url, endpoint)
            assert.deepEqual(body, {
              format: intakeFormat,
              request: input.request,
              messages: clipped,
            })
            return Response.json({
              format: body.format,
              request: body.request,
              draft,
              references: [[2, 1]],
            })
          }
          assert.equal(
            url,
            policy.provider === 'ark'
              ? 'https://ark.cn-beijing.volces.com/api/v3/chat/completions'
              : 'https://ws-1.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions',
          )
          assert.deepEqual(Object.keys(body).sort(), ['messages', 'model'])
          assert.equal(body.messages.length, 2)
          assert.deepEqual(body.messages[1], { role: 'user', content: JSON.stringify(clipped) })
          return Response.json({ choices: [{ message: { content: JSON.stringify(draft) } }] })
        },
        policy,
        rawMessages,
      )
      const excerpts = evidence(),
        selection = { ...input, excerpts }
      assert.equal((await call('draft', selection, 'VIEWER')).statusCode, 403)
      assert.equal(calls.length, 0)
      const sent = await call('draft', selection)
      assert.equal(sent.statusCode, 200)
      assert.deepEqual(sent.json().receipt.excerpts, excerpts)
      assert.deepEqual((await call('draft', selection)).json(), sent.json())
      assert.equal((await call('draft', input)).statusCode, 409)
      const narrower = evidence()
      narrower.ranges[0]!.pop()
      narrower.sha256 = digest(JSON.stringify(['〔已省略〕导出🔒明细。〔已省略〕', clipped[1]]))
      assert.equal((await call('draft', { ...input, excerpts: narrower })).statusCode, 409)
      assert.equal(
        (await call('draft', { ...selection, items: [...items].reverse() })).statusCode,
        409,
      )
      assert.equal((await call('draft', selection, 'ADMIN')).statusCode, 409)
      assert.equal(calls.length, 1)
      assert.doesNotMatch(
        calls[0]!,
        /LOCAL_|private-channel|Private sender|ranges|excerpts|sha256|ticket-/,
      )
      assert.doesNotMatch(JSON.stringify(store.history('ONE')), /LOCAL_|只看本店|导出🔒|sha256/)
      assert.doesNotMatch(
        JSON.stringify(store.get('ONE', 'intakeDraft', input.request)),
        /LOCAL_|只看本店|导出🔒/,
      )
      assert.equal(store.count('ONE', 'requirement'), 0)
      assert.equal(store.count('ONE', 'run'), 0)
      const personal = await call('drafts/' + input.request)
      assert.deepEqual(personal.json().draft, sent.json())
      assert.deepEqual(
        personal.json().entries.map((e: { text: string }) => e.text),
        rawMessages,
      )
      const created = await call('commands', {
        type: 'requirement.create',
        items,
        draft: input.request,
        value: sampleBrief,
      })
      assert.equal(created.statusCode, 200)
      const record = await call('drafts/' + input.request, undefined, 'VIEWER')
      assert.deepEqual(record.json().draft.receipt.excerpts, excerpts)
      assert.deepEqual(
        record.json().entries.map((e: { text: string }) => e.text),
        rawMessages,
      )
      assert.equal(calls.length, 1)
      assert.equal(store.count('ONE', 'run'), 0)
    },
  )
}

test('malformed, incomplete, stale and unconfirmed selections never fall back to legacy full-text cloud delivery', async (t) => {
  let attempts = 0
  const { call, input, store } = await lab(
    t,
    async () => {
      attempts++
      throw Error('unexpected')
    },
    clouds[0]!,
    rawMessages,
  )
  const proof = evidence(),
    item = proof.ranges[1]!
  const split = rawMessages[0]!.indexOf('🔒') + 1
  const cases: [number, unknown][] = [
    [400, null],
    [400, { ranges: proof.ranges }],
    [400, { ...proof, ranges: [item] }],
    [400, { ...proof, ranges: [[], item] }],
    [400, { ...proof, ranges: [[range(0, 4), range(3, 6)], item] }],
    [400, { ...proof, ranges: [[range(0, 3), range(3, 6)], item] }],
    [422, { ...proof, ranges: [[range(0, split)], item] }],
    [422, { ...proof, ranges: [[range(0, rawMessages[0]!.indexOf('\n'))], item] }],
    [400, { ...proof, replacement: 'manual text' }],
    [409, { ...proof, sha256: '0'.repeat(64) }],
  ]
  for (const [status, excerpts] of cases) {
    const result = await call('draft', { ...input, excerpts })
    assert.equal(result.statusCode, status)
    assert.doesNotMatch(result.body, /LOCAL_|导出🔒|manual text/)
  }
  assert.equal((await call('draft', { items: input.items, excerpts: proof })).statusCode, 400)
  assert.equal(
    (await call('draft', { ...input, versions: [1, 2], excerpts: proof })).statusCode,
    409,
  )
  assert.equal(attempts, 0)
  assert.equal(store.count('ONE', 'intakeDraft'), 0)
})

test('limits apply after adding all omission markers, allowing long originals to be shortened safely', async (t) => {
  const received: string[][] = []
  const { call, input } = await lab(
    t,
    async (_, opts) => {
      const { format, request, messages } = JSON.parse(String(opts?.body))
      received.push(messages)
      return Response.json({ format, request, draft })
    },
    bot,
    ['a'.repeat(24000), 'b'.repeat(24000)],
  )
  const proof = (a: number, b: number) => {
    const copies = ['a'.repeat(a) + '〔已省略〕', 'b'.repeat(b) + '〔已省略〕']
    return {
      ...input,
      excerpts: { ranges: [[range(0, a)], [range(0, b)]], sha256: digest(JSON.stringify(copies)) },
    }
  }
  assert.equal((await call('draft', input)).statusCode, 422)
  assert.equal((await call('draft', proof(23999, 1))).statusCode, 422)
  assert.equal((await call('draft', proof(16000, 16000))).statusCode, 422)
  assert.equal(received.length, 0)
  assert.equal((await call('draft', proof(1, 2))).statusCode, 200)
  assert.deepEqual(received, [['a〔已省略〕', 'bb〔已省略〕']])
})
