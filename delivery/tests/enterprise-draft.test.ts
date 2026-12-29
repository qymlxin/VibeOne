import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import {
  draftEndpoint,
  intakeDraftRequest,
  intakeDraftResponse,
  intakeFormat,
  type DraftPayload,
} from '../packages/contracts/intake-drafts.ts'
import { enterpriseDraft } from '../apps/server/enterprise-draft.ts'
import { contracts } from '../scripts/contracts.ts'

const endpoint = 'https://team.example/webhook/triage'
const input: DraftPayload = {
  format: intakeFormat,
  request: randomUUID(),
  messages: ['导出账单', '仅限本店。'],
}
const draft = {
  title: '按门店导出',
  description: '月末对账',
  criteria: ['导出账单', '只含本店'],
  questions: [],
}
const reply = { format: intakeFormat, request: input.request, draft, references: [[1], [1, 2]] }

test('both operator guides ship a matching request and accepted response', async () => {
  const read = (language: string) => {
    const guide = readFileSync(
      new URL(`../docs/guides/intake-drafts${language}.md`, import.meta.url),
      'utf8',
    )
    const examples = Array.from(guide.matchAll(/```json\n([\s\S]+?)\n```/g), ([, json]) =>
      JSON.parse(json!),
    )
    assert.equal(examples.length, 3)
    assert.deepEqual(Object.keys(examples[2]), ['excerpts'])
    return {
      body: intakeDraftRequest.parse(examples[0]),
      reply: intakeDraftResponse.parse(examples[1]),
      excerpts: examples[2].excerpts,
    }
  }
  const examples = read('')
  assert.deepEqual(read('.zh-CN'), examples)
  const got = await enterpriseDraft(endpoint, 'fixture', examples.body, async () =>
    Response.json(examples.reply),
  )
  assert.deepEqual(got, examples.reply)
})

test('only canonical HTTPS intake endpoints with a path are allowed', () => {
  for (const valid of [
    endpoint,
    'https://localhost:1234/v1/triage/',
    'https://127.0.0.1:9991/webhook',
  ])
    assert.equal(draftEndpoint.parse(valid), valid)
  for (const url of [
    'not a url',
    ' ' + endpoint,
    endpoint + '\t',
    'https://.example/v1',
    'https://abc:0/v1',
    'http://localhost/endpoint',
    'https://team.example/',
    endpoint + '?',
    endpoint + '#fragment',
    endpoint + '?q=1',
    endpoint + '//other',
    endpoint + '/%20',
    endpoint + '/../trace',
    'https://user:pass@team.example/draft',
    'https://team.example@elsewhere.example/draft',
    'https://team.example\\other/draft',
  ])
    assert.equal(draftEndpoint.safeParse(url).success, false, url)
})

test('the outgoing operation exports its own bearer scheme and strict request and response schemas', () => {
  const api = contracts('test')['openapi.json']
  const target = api.webhooks.intakeDraft.post
  assert.equal(target.operationId, 'suggestIntakeDraft')
  assert.deepEqual(target.security, [{ draftService: [] }])
  assert.equal(api.components.securitySchemes.draftService.type, 'http')
  for (const key of ['IntakeDraftRequest', 'IntakeDraftResponse']) {
    const shape = api.components.schemas[key] as { additionalProperties?: boolean }
    assert.equal(shape.additionalProperties, false)
    assert.doesNotMatch(JSON.stringify(shape), /excerpts|sha256|ranges/)
  }
  for (const key of ['DraftRequest', 'DraftResult', 'DraftRecord'])
    assert.match(JSON.stringify(api.components.schemas[key]), /excerpts/)
  assert.match(JSON.stringify(target.requestBody), /IntakeDraftRequest/)
  assert.match(JSON.stringify(target.responses), /IntakeDraftResponse/)
})
test('draft wire format is a text-only, bounded request with an optional complete source map', () => {
  assert.deepEqual(intakeDraftRequest.parse(input), input)
  for (const messages of [
    [],
    ['  '],
    ['x'.repeat(24001)],
    ['x'.repeat(20000), 'x'.repeat(12000)],
    Array(31).fill('a'),
  ])
    assert.throws(() => intakeDraftRequest.parse({ ...input, messages }))
  assert.throws(() => intakeDraftRequest.parse({ ...input, role: 'developer' }))
  assert.equal(intakeDraftResponse.parse({ ...reply, references: undefined }).references, undefined)
  for (const references of [
    [],
    [[1]],
    [[0], [2]],
    [[1], [2, 2]],
    [[1], [31]],
    [[1], [1.2]],
    [[1], []],
  ])
    assert.throws(() => intakeDraftResponse.parse({ ...reply, references }))
  for (const extra of [
    { permission: 'accept' },
    { tools: [] },
    { criteria: ['a\nb'] },
    { questions: ['a\nb'] },
  ])
    assert.throws(() => intakeDraftResponse.parse({ ...reply, draft: { ...draft, ...extra } }))
  assert.throws(() => intakeDraftResponse.parse({ ...reply, action: 'deploy' }))
})

test('enterprise requests are direct and reject invalid envelopes, redirects and mismatched references', async () => {
  let sent = 0
  const value = await enterpriseDraft(endpoint, 'test', input, async (url, opts) => {
    sent++
    assert.equal(url, endpoint)
    assert.equal(opts?.method, 'POST')
    assert.equal(opts?.redirect, 'error')
    assert.ok(opts?.signal)
    assert.deepEqual(opts?.headers, {
      authorization: 'Bearer test',
      'content-type': 'application/json',
      accept: 'application/json',
    })
    assert.deepEqual(JSON.parse(String(opts?.body)), input)
    return Response.json(reply, { headers: { 'content-type': 'application/json; charset=utf-8' } })
  })
  assert.equal(sent, 1)
  assert.deepEqual(value, reply)
  for (const res of [
    Response.redirect('https://elsewhere.example'),
    Response.json(reply, { status: 202 }),
    new Response(JSON.stringify(reply)),
    Response.json({ ...reply, request: randomUUID() }),
    Response.json({ ...reply, references: [[1], [3]] }),
    Response.json({ ...reply, ignored: 'x'.repeat(262145) }),
  ]) {
    await assert.rejects(enterpriseDraft(endpoint, 'test', input, async () => res))
  }
})
