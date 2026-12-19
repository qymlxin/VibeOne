import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { event, signedRequest } from '../packages/plugin-sdk/src/index.ts'
import { Journal } from '../apps/deployer/journal.ts'
import { listen } from '../apps/deployer/listener.ts'
import { loopback } from './fixtures.ts'
import { config, order, secrets } from './deployer-fixture.ts'

test('loopback receiver reserves signed requests and fails closed on unreachable preflight', async (t) => {
  const calls: string[] = []
  const workspace = await loopback(t, async (req, res) => {
    const chunks: Buffer[] = []
    for await (const part of req) chunks.push(part)
    assert.equal(req.url, '/api/hooks/ONE/receipts/live')
    assert.equal(req.headers.authorization, 'Bearer ' + secrets().receiptKey)
    calls.push(Buffer.concat(chunks).toString())
    res
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ id: 'ONE-1', version: 22 }))
  })
  // The temporary HTTP listener cannot answer a Kubernetes TLS handshake.
  const spec = { ...config, workspace, port: 0, kubernetes: workspace.replace('http:', 'https:') }
  const journal = new Journal(':memory:', spec)
  const output: string[] = []
  const server = await listen(spec, secrets, journal, (message) => output.push(message))
  t.after(async () => {
    await server.close()
    journal.close()
  })
  const address = server.address
  assert.ok(address && typeof address !== 'string')
  assert.equal(address.address, '127.0.0.1')
  const url = 'http://127.0.0.1:' + address.port
  const job = order()
  const ev = event(
    job.project,
    job.attempt,
    'release.deploy.requested',
    job.requirement,
    new Date().toISOString(),
    job,
  )
  const { headers, body } = signedRequest(ev, secrets().signingKey)
  const post = (text = body, extra: Record<string, string> = {}) =>
    fetch(url + '/deploy', { method: 'POST', headers: { ...headers, ...extra }, body: text })
  assert.equal((await fetch(url + '/readyz')).status, 200)
  assert.equal((await fetch(url + '/deploy')).status, 404)
  assert.equal((await post(body, { 'content-type': 'application/json' })).status, 415)
  assert.equal((await post(body, { 'content-encoding': 'gzip' })).status, 415)
  assert.equal((await post('x'.repeat(16385))).status, 413)
  assert.equal((await post(body + ' ')).status, 400)
  assert.equal(journal.active(), undefined)
  const accepted = await Promise.all([post(), post(), post()])
  assert.ok(accepted.every((r) => r.status === 202))
  for (let n = 0; n < 60 && journal.active(); n++) await delay(30)
  assert.equal(calls.length, 1)
  assert.equal(JSON.parse(calls[0]!).success, false)
  assert.equal(journal.get(job.attempt)?.state, 'settled')
  assert.equal(output.filter((line) => line.endsWith('accepted')).length, 1)
  assert.equal((await post()).status, 202)
  assert.equal(calls.length, 1)
  for (const key of Object.values(secrets()))
    assert.ok(!JSON.stringify({ output, calls }).includes(key))
})
