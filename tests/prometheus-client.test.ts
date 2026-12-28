import test from 'node:test'
import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { inspectPrometheus } from '../apps/server/prometheus-client.ts'
import { rangeSelector } from '../packages/contracts/prometheus.ts'
import { matrix, limit, privateProm, windowPolicy } from './prometheus-fixture.ts'
import { loopback } from './fixtures.ts'

const token = 'inbound-token'
const query = 'min(up{job="private-expression"})'
const params = { ...limit, window: windowPolicy }
test('range selectors use a single form POST without query details in the URL and retain authenticated instant GET', async (t) => {
  const calls: {
    method?: string
    url?: string
    body: string
    auth?: string
    type?: string
    cache?: string
  }[] = []
  const root = await loopback(t, async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    calls.push({
      method: req.method,
      url: req.url,
      body,
      auth: req.headers.authorization,
      type: req.headers['content-type'],
      cache: req.headers['cache-control'],
    })
    if (req.method === 'POST') {
      const at = Number(new URLSearchParams(body).get('time')) * 1000
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'content-encoding': 'gzip',
      })
      return res.end(gzipSync(JSON.stringify(matrix(at))))
    }
    // Some legacy frontends omit Content-Type.
    res.end(
      JSON.stringify({
        status: 'success',
        data: { resultType: 'scalar', result: [Date.now() / 1000, '1'] },
      }),
    )
  })
  const url = root + '/prom/'
  const result = await inspectPrometheus({ ...params, url }, token)
  assert.equal(result.status, 'healthy', result.summary)
  assert.doesNotMatch(JSON.stringify(result), privateProm)
  assert.equal(calls.length, 1)
  const call = calls[0]!
  assert.equal(call.method, 'POST')
  assert.equal(call.url, '/prom/api/v1/query')
  assert.equal(call.auth, 'Bearer ' + token)
  assert.match(call.type!, /^application\/x-www-form-urlencoded/)
  assert.equal(call.cache, 'no-store')
  assert.deepEqual(Object.fromEntries(new URLSearchParams(call.body)), {
    query: rangeSelector(windowPolicy),
    time: String(Date.parse(result.prometheus!.endedAt) / 1000),
    timeout: '5s',
  })
  const old = await inspectPrometheus({ ...limit, query, url })
  assert.equal(old.status, 'healthy', old.summary)
  assert.equal(old.prometheus, undefined)
  assert.equal(calls.length, 2)
  assert.equal(calls[1]!.auth, undefined)
  assert.equal(calls[1]!.method, 'GET')
  assert.deepEqual(Object.fromEntries(new URL(calls[1]!.url!, root).searchParams), {
    query,
    timeout: '5s',
  })
})

test('incomplete, stale, unauthenticated and oversized metrics return only a bounded reason', async (t) => {
  let mode = ''
  let count = 0
  const root = await loopback(t, (req, res) => {
    count++
    res.setHeader('content-type', 'application/json')
    const data =
      req.method === 'POST'
        ? matrix(Math.floor(Date.now() / 1000) * 1000)
        : { status: 'success', data: { resultType: 'scalar', result: [Date.now() / 1000, '1'] } }
    if (mode === 'redirect') return res.writeHead(302, { location: '/private-error' }).end()
    if (mode === 'stale' || mode === 'future')
      res.setHeader(
        'date',
        new Date(Date.now() + (mode === 'stale' ? -400000 : 400000)).toUTCString(),
      )
    if (mode === 'age') res.setHeader('age', '1')
    if (mode === 'warning') res.setHeader('warning', 'private-error')
    if (mode === 'no-date') res.sendDate = false
    if (mode === 'no-type') res.removeHeader('content-type')
    if (mode === 'type') res.setHeader('content-type', 'text/html')
    if (mode === 'charset') res.setHeader('content-type', 'application/json; charset=utf-16')
    if (mode === 'partial') res.statusCode = 206
    if (mode === 'range') res.setHeader('content-range', 'bytes 0-100/200')
    if (mode === 'bad-auth') res.statusCode = 403
    if (mode === 'failed') res.statusCode = 503
    if (mode === 'too-large') {
      res.setHeader('content-encoding', 'gzip')
      return res.end(gzipSync(' '.repeat(4 * 1024 * 1024) + JSON.stringify(data)))
    }
    if (mode === 'warnings') Object.assign(data, { warnings: ['private-error'] })
    res.end(JSON.stringify(data))
  })
  for (mode of [
    'redirect',
    'stale',
    'future',
    'age',
    'warning',
    'type',
    'charset',
    'partial',
    'range',
    'bad-auth',
    'failed',
    'too-large',
    'warnings',
    'no-type',
    'no-date',
  ]) {
    for (const window of [true, false]) {
      if (!window && (mode === 'no-date' || mode === 'no-type')) continue
      const before = count
      const result = await inspectPrometheus(
        window ? { ...params, url: root } : { ...limit, query, url: root },
        token,
      )
      assert.equal(result.status, 'unknown', mode)
      assert.equal(result.prometheus, undefined)
      assert.doesNotMatch(JSON.stringify(result), privateProm)
      assert.equal(count, before + 1)
    }
  }
})

test('credential or policy overrides cannot select another service or issue an arbitrary expression', async (t) => {
  const calls = t.mock.method(globalThis, 'fetch', async () => Response.error())
  const url = 'https://metrics.example'
  for (const target of [
    { ...params, url, query },
    { ...params, url, window: { ...windowPolicy, metric: 'sum(up)' } },
    { ...params, url, window: { ...windowPolicy, labels: [{ name: 'job', value: 'x"}[3s]' }] } },
    { ...params, url: url + '?query=up' },
    { ...params, url: url + '/../admin' },
    { ...params, url: 'http://remote.example' },
    { ...params, url: 'https://root:secret@metrics.example' },
    { ...limit, url, query: '' },
  ])
    assert.equal((await inspectPrometheus(target)).status, 'unknown')
  for (const value of [token + ' ', token + '\nmore', ''])
    assert.equal((await inspectPrometheus({ ...params, url }, value)).status, 'unknown')
  assert.equal(calls.mock.callCount(), 0)
})

test('one total deadline also cancels a stalled response body', async (t) => {
  const timeout = AbortSignal.timeout.bind(AbortSignal)
  const deadlines: number[] = []
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    deadlines.push(ms)
    return timeout(300)
  })
  const root = await loopback(t, (_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.write('{"status":"success"')
  })
  const result = await inspectPrometheus({ ...params, url: root })
  assert.equal(result.status, 'unknown')
  assert.match(result.summary, /超时/)
  assert.deepEqual(deadlines, [7000])
})
