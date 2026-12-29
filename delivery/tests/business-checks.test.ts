import assert from 'node:assert/strict'
import test from 'node:test'
import { inspectBusiness } from '../apps/server/business-checks.ts'
import {
  businessRule,
  businessUrl,
  separateBusinessUrl,
  type BusinessRule,
} from '../packages/contracts/business.ts'
import { loopback } from './fixtures.ts'

const status = { kind: 'json', pointer: '/service/status', expected: 'UP' } as const
const ready = { kind: 'text', expected: 'ready' } as const
const token = 'private-token'
const body = JSON.stringify({ service: { status: 'UP' }, private: token })
const secret = /private-token|private\.example|\/service\/status|UP|ready|127\.0\.0/
test('business rules permit only exact public status values, bounded pointers and fixed GET paths', async (t) => {
  for (const pointer of [
    '',
    'status',
    '/',
    '/foo//ready',
    '/../status',
    '/foo~1bar',
    '/constructor',
    '/0/__proto__',
    '/x/prototype/y',
    '/x'.repeat(9),
    '/x%3F',
  ]) {
    assert.equal(businessRule.safeParse({ ...status, pointer }).success, false, pointer)
  }
  for (const expected of [
    null,
    {},
    [],
    2 ** 31,
    0.1,
    '',
    'with spaces',
    'a'.repeat(65),
    'UP*',
    'ok?',
  ]) {
    assert.equal(businessRule.safeParse({ ...status, expected }).success, false, String(expected))
  }
  assert.equal(businessRule.safeParse({ ...ready, pointer: '/ok' }).success, false)
  for (const url of [
    'https://app.example',
    'https://app.example:8443/api/ready',
    'http://localhost:8888/',
    'http://[::1]/ready',
  ])
    assert.ok(businessUrl(url), url)
  const call = t.mock.method(globalThis, 'fetch', async () => Response.error())
  for (const url of [
    'https://user@private.example',
    'http://private.example/health',
    'https://app.example/%73tatus',
    'https://app.example//status',
    'https://app.example/../status',
    'https://app.example?#',
    'https://app.example:0',
    'file:///tmp/a',
    'https://app.example/health?q=1',
  ]) {
    assert.equal((await inspectBusiness(url, status)).status, 'unknown', url)
  }
  assert.equal(
    (await inspectBusiness('https://private.example', status, 'bad\nheader')).status,
    'unknown',
  )
  assert.equal(
    (await inspectBusiness('https://private.example', { ...status, pointer: '**' })).status,
    'unknown',
  )
  assert.equal(call.mock.callCount(), 0)
  for (const alias of [
    'http://localhost:4111/status/',
    'http://[::1]:4111/%73tatus',
    'http://localhost.:4111//STATUS?x=1',
  ])
    assert.equal(separateBusinessUrl('http://127.0.0.1:4111/status', [alias]), false)
  assert.ok(
    separateBusinessUrl('https://shop.example/ready', [
      'https://shop.example/deploy',
      'https://shop.example/status',
    ]),
  )
})
test('local HTTP verifies one authenticated GET, JSON scalars, media types, exact text and redaction', async (t) => {
  const requests: string[] = []
  let wire = body,
    mime = 'application/vnd.spring-boot.actuator.v3+json; charset=UTF-8'
  const base = await loopback(t, (req, res) => {
    requests.push(req.method + ' ' + req.url)
    assert.equal(req.headers.authorization, 'Bearer ' + token)
    assert.match(String(req.headers['cache-control']), /no-store|no-cache/)
    res.setHeader('content-type', mime)
    res.end(wire)
  })
  async function check(rule: BusinessRule, content: string, expected = 'healthy') {
    wire = content
    const count = requests.length
    const read = await inspectBusiness(base + '/private', rule, token)
    assert.equal(requests.length, count + 1)
    assert.equal(requests.at(-1), 'GET /private')
    assert.equal(read.status, expected, read.summary + ' ' + content.slice(0, 100))
    assert.deepEqual(
      read.business,
      expected === 'healthy' ? { kind: rule.kind, status: 200 } : undefined,
    )
    assert.doesNotMatch(JSON.stringify(read), secret)
  }
  await check(status, body)
  await check(status, JSON.stringify({ service: { status: 'DOWN' }, hint: token }), 'unhealthy')
  await check(status, JSON.stringify({ service: { status: true } }), 'unhealthy')
  mime = 'application/json'
  await check(
    { ...status, pointer: '/checks/0/healthy', expected: false },
    JSON.stringify({ checks: [{ healthy: false }, { healthy: true }], other: '"}]' }),
  )
  await check({ ...status, pointer: '/checks/length', expected: 1 }, '{"checks":[1]}', 'unknown')
  await check({ ...status, pointer: '/checks/00', expected: 2 }, '{"checks":[2]}', 'unknown')
  await check({ ...status, pointer: '/code', expected: 2 }, '{"code":2}')
  await check(
    { ...status, pointer: '/code', expected: 2 },
    '{"code":2.0000000000000001}',
    'unknown',
  )
  for (const content of [
    '{',
    '{}',
    '[]',
    '{"service":null}',
    '{"service":{"status":{}}}',
    '{"service":{"status":"DOWN","status":"UP"}}',
    '{"service":{"sta\\u0074us":"DOWN","status":"UP"}}',
    '{"x":0,"x":1,"service":{"status":"UP"}}',
    JSON.stringify({ service: { status: 'UP' }, hint: '\ufffd' }),
    '{"service":{"status":"UP"},"extra":' + '['.repeat(34) + ']'.repeat(34) + '}',
  ])
    await check(status, content, 'unknown')
  await check(ready, 'ready', 'unknown')
  mime = 'text/plain;charset="utf-8"'
  for (const text of ['ready', 'ready\n', 'ready\r\n']) await check(ready, text)
  for (const text of ['READY', 'ready ', 'prefix ready', 'ready\n\n', 'ready\r'])
    await check(ready, text, 'unhealthy')
})
test('stale, malformed, partial, oversized, redirected and delayed HTTP cannot pass acceptance', async (t) => {
  let mode = ''
  let redirects = 0
  const base = await loopback(t, (req, res) => {
    if (req.url === '/unexpected') redirects++
    if (mode === 'timeout') return
    res.setHeader('content-type', 'application/json')
    if (mode === 'mime') res.setHeader('content-type', 'application/json;charset=latin1')
    if (mode === 'cached') res.setHeader('age', '1')
    if (mode === 'stale') res.setHeader('date', new Date(Date.now() - 400000).toUTCString())
    if (mode === 'future') res.setHeader('date', new Date(Date.now() + 400000).toUTCString())
    if (mode === 'date') res.sendDate = false
    if (mode === 'range') res.setHeader('content-range', 'bytes 0-1/123')
    if (mode === 'redirect') {
      res.statusCode = 302
      res.setHeader('location', '/unexpected')
    }
    if (/^\d+$/.test(mode)) res.statusCode = Number(mode)
    if (mode === 'oversize') res.write(' '.repeat(65537))
    res.end(body)
  })
  for (mode of [
    'mime',
    'cached',
    'stale',
    'future',
    'date',
    'range',
    'redirect',
    'oversize',
    '206',
    '204',
    '401',
    '403',
    '404',
    '503',
  ]) {
    const read = await inspectBusiness(base + '/ready', status, token)
    assert.equal(read.status, ['404', '503'].includes(mode) ? 'unhealthy' : 'unknown', mode)
    assert.equal(read.business, undefined)
    assert.doesNotMatch(JSON.stringify(read), secret)
  }
  assert.equal(redirects, 0)
  const timeout = AbortSignal.timeout.bind(AbortSignal)
  mode = 'timeout'
  const timer = t.mock.method(AbortSignal, 'timeout', (ms: number) =>
    timeout(ms === 7000 ? 40 : ms),
  )
  assert.equal((await inspectBusiness(base + '/ready', status)).status, 'unknown')
  assert.ok(timer.mock.calls.some((c) => c.arguments[0] === 7000))
})
