import test from 'node:test'
import assert from 'node:assert/strict'
import tls from 'node:tls'
import { once } from 'node:events'
import { createServer, type Socket } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { inspectCertificate } from '../apps/server/domain-checks.ts'
import { certificateServer } from './domain-tls-fixture.ts'

test('a trusted TLS handshake checks one gateway and the earliest available chain expiry without sending HTTP', async (t) => {
  const lab = await certificateServer(t)
  const sample = (host = lab.host, minDays = 30) => inspectCertificate({ host, minDays })
  assert.equal((await sample('127.0.0.1')).status, 'unknown')
  assert.equal(lab.options.length, 0)
  const current = await sample()
  assert.equal(current.status, 'healthy', current.summary)
  assert.match(current.summary, /剩余 6[01] 天 · 要求 ≥ 30 天 · .* UTC 到期/)
  assert.equal(lab.options.length, 1)
  const [options] = lab.options
  assert.equal(options?.host, lab.host + '.')
  assert.equal(options?.servername, lab.host)
  assert.equal(options?.port, 443)
  assert.equal(options?.autoSelectFamily, false)
  assert.equal(options?.rejectUnauthorized, true)
  assert.equal(options?.checkServerIdentity, tls.checkServerIdentity)
  for (const [name, target, reason] of [
    ['current', 'other.example', /域名不匹配/],
    ['expired', lab.host, /已过期/],
    ['future', lab.host, /尚未生效/],
    ['untrusted', lab.host, /信任校验/],
    ['chained', lab.host, /剩余 [78] 天/],
  ] as const) {
    lab.present(name)
    const result = await sample(target)
    assert.equal(result.status, 'unhealthy', name + ' ' + result.summary)
    assert.match(result.summary, reason)
    assert.doesNotMatch(result.summary, /example|Isolated|BEGIN|127\.0/)
  }
  lab.present('current')
  const boundary = lab.expires - 30 * 86400000
  let now = boundary
  t.mock.method(Date, 'now', () => now)
  assert.equal((await sample()).status, 'healthy')
  now++
  const warning = await sample()
  assert.equal(warning.status, 'unhealthy')
  assert.match(warning.summary, /剩余 29 天/)
  now = lab.expires
  assert.match((await sample()).summary, /已过期/)
  assert.equal(lab.bytes(), 0)
})

test(
  'a stalled certificate handshake closes under one deadline and does not retry',
  { timeout: 12000 },
  async (t) => {
    const clients = new Set<Socket>()
    let opened = 0
    const server = createServer((s) => {
      opened++
      clients.add(s)
      s.on('error', () => {})
      s.once('close', () => clients.delete(s))
      s.resume()
    })
    t.after(() => {
      for (const s of clients) s.destroy()
      server.close()
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const target = server.address()
    assert.ok(target && typeof target !== 'string')
    const connect = tls.connect
    t.mock.method(tls, 'connect', (options: tls.ConnectionOptions) =>
      connect({ ...options, host: '127.0.0.1', port: target.port }),
    )
    const result = await inspectCertificate({ host: 'orders.example', minDays: 15 })
    assert.equal(result.status, 'unknown')
    assert.match(result.summary, /超时/)
    await delay(50)
    assert.equal(opened, 1)
    assert.equal(clients.size, 0)
  },
)
