import test from 'node:test'
import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { inspectNodeCapacity } from '../apps/server/node-client.ts'
import { loopback } from './fixtures.ts'
import { metrics, policy, privateNodeData } from './node-capacity-fixture.ts'

const type = 'text/plain; version=0.0.4; charset=utf-8; escaping=underscores'
const token = 'private-token'
test('a single bearer-authenticated GET accepts bounded direct Prometheus text, gzip and no forwarding', async (t) => {
  const requests: {
    method?: string
    path?: string
    accept?: string
    token?: string
    cache?: string
  }[] = []
  const root = await loopback(t, (req, res) => {
    requests.push({
      method: req.method,
      path: req.url,
      accept: req.headers.accept,
      token: req.headers.authorization,
      cache: req.headers['cache-control'],
    })
    res.setHeader('content-type', type)
    if (req.url === '/redirect') return res.writeHead(307, { location: '/other' }).end()
    if (req.url === '/public') return res.end(metrics({ readonly: 1 }))
    res.setHeader('content-encoding', 'gzip')
    res.end(gzipSync(metrics()))
  })
  const healthy = await inspectNodeCapacity(root + '/metrics', policy, token)
  assert.equal(healthy.status, 'healthy', healthy.summary)
  assert.doesNotMatch(JSON.stringify(healthy), privateNodeData)
  assert.deepEqual(requests, [
    {
      method: 'GET',
      path: '/metrics',
      accept: 'text/plain; version=0.0.4',
      token: 'Bearer ' + token,
      cache: 'no-store',
    },
  ])
  const readOnly = await inspectNodeCapacity(root + '/public', policy)
  assert.equal(readOnly.status, 'unhealthy')
  assert.equal(requests[1]?.token, undefined)
  assert.equal((await inspectNodeCapacity(root + '/redirect', policy, token)).status, 'unknown')
  assert.deepEqual(
    requests.map((x) => x.path),
    ['/metrics', '/public', '/redirect'],
  )
})

test('partial, cached, stale, malformed and oversized responses never yield evidence', async (t) => {
  let mode = ''
  const root = await loopback(t, (_req, res) => {
    res.setHeader('content-type', type)
    if (mode === 'absent') res.sendDate = false
    if (mode === 'invalid') res.setHeader('date', 'not-a-date')
    if (mode === 'stale' || mode === 'future')
      res.setHeader(
        'date',
        new Date(Date.now() + (mode === 'stale' ? -45_000 : 45_000)).toUTCString(),
      )
    if (mode === 'age') res.setHeader('age', '1')
    if (mode === 'warning') res.setHeader('warning', 'stale')
    if (mode === 'range') res.setHeader('content-range', 'bytes 0-1/2')
    if (mode === 'partial') res.statusCode = 206
    if (mode === 'auth') res.statusCode = 401
    if (mode === 'failed') res.statusCode = 500
    if (mode === 'empty') res.statusCode = 204
    if (mode === 'html') res.setHeader('content-type', 'text/html')
    if (mode === 'openmetrics')
      res.setHeader('content-type', 'application/openmetrics-text; version=1.0.0')
    if (mode === 'charset') res.setHeader('content-type', 'text/plain; charset=latin1')
    if (mode === 'version') res.setHeader('content-type', 'text/plain; version=1.0.0')
    if (mode === 'repeated')
      res.setHeader('content-type', 'text/plain; version=0.0.4; version=0.0.4')
    if (mode === 'invalid-utf8') res.write(Buffer.from([0xff, 0x0a]))
    if (mode === 'too-large' || mode === 'expanded') {
      const body = metrics() + '# ' + 'x'.repeat(4 * 1024 * 1024) + '\n'
      if (mode === 'too-large') return res.end(body)
      res.setHeader('content-encoding', 'gzip')
      return res.end(gzipSync(body))
    }
    return res.end(metrics())
  })
  for (mode of [
    'absent',
    'invalid',
    'stale',
    'future',
    'age',
    'warning',
    'range',
    'partial',
    'auth',
    'failed',
    'empty',
    'html',
    'openmetrics',
    'charset',
    'version',
    'repeated',
    'invalid-utf8',
    'too-large',
    'expanded',
  ]) {
    const result = await inspectNodeCapacity(root, policy, token)
    assert.equal(result.status, 'unknown', mode)
    assert.equal(result.capacity, undefined)
    assert.doesNotMatch(JSON.stringify(result), privateNodeData)
    if (mode === 'auth') assert.match(result.summary, /访问权限/)
    if (mode === 'stale') assert.match(result.summary, /时钟/)
  }
})

test('invalid target, policy and credentials fail before any request', async (t) => {
  const call = t.mock.method(globalThis, 'fetch', async () => Response.error())
  const url = 'https://metrics.example/metrics'
  for (const target of [
    url + '?token=x',
    url + '#private',
    'http://remote.example/',
    'file:///tmp/m',
  ])
    assert.equal((await inspectNodeCapacity(target, policy)).status, 'unknown')
  for (const mountpoint of ['', '/data/..', '/*'])
    assert.equal((await inspectNodeCapacity(url, { ...policy, mountpoint })).status, 'unknown')
  for (const invalid of ['', token + '\nheader', token + ' space'])
    assert.equal((await inspectNodeCapacity(url, policy, invalid)).status, 'unknown')
  const original = process.env.NODE_TLS_REJECT_UNAUTHORIZED
  try {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'
    assert.equal((await inspectNodeCapacity(url, policy)).status, 'unknown')
  } finally {
    if (original === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED
    else process.env.NODE_TLS_REJECT_UNAUTHORIZED = original
  }
  assert.equal(call.mock.callCount(), 0)
})

test('the seven-second deadline covers the response body and does not retry', async (t) => {
  const timeout = AbortSignal.timeout.bind(AbortSignal)
  const deadlines: number[] = []
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    deadlines.push(ms)
    return timeout(250)
  })
  let count = 0
  const root = await loopback(t, (_req, res) => {
    count++
    res.writeHead(200, { 'content-type': type })
    res.write(metrics())
  })
  const reading = await inspectNodeCapacity(root, policy)
  assert.equal(reading.status, 'unknown')
  assert.match(reading.summary, /超时/)
  assert.deepEqual(deadlines, [7000])
  assert.equal(count, 1)
})
