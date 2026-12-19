import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from '../apps/server/server.ts'
import { fixture, testKey } from './fixtures.ts'
import { certificateServer } from './domain-tls-fixture.ts'
import { dnsServer } from './domain-dns-fixture.ts'

test('manual HTTP requests can name a registered check but cannot override it or expose its private targets', async (t) => {
  const cert = await certificateServer(t)
  const dns = await dnsServer(t)
  const common = { owner: 'Ops', environment: 'stage', host: cert.host }
  const { config, store } = fixture(t, {
    resources: [
      { ...common, id: 'cert', name: 'Certificate', type: 'tls' },
      {
        ...common,
        id: 'records',
        name: 'Addresses',
        type: 'dns',
        record: 'A',
        expected: ['192.0.2.2', '192.0.2.1'],
      },
    ],
    environments: [
      {
        id: 'stage',
        name: 'Stage',
        production: false,
        delivery: 'manual',
        checks: ['cert', 'records'],
      },
    ],
  })
  const app = await createServer({ config, store, origin: 'https://work.example' })
  t.after(() => app.close())
  const headers = (role: string) => ({
    host: 'work.example',
    authorization: 'Bearer ' + testKey('USER_' + role),
  })
  const base = '/api/projects/ONE'
  const request = (id: string, payload: object = {}, role = 'OPERATOR') =>
    app.inject({ method: 'POST', url: base + '/probes/' + id, payload, headers: headers(role) })
  for (const id of ['cert', 'records']) {
    assert.equal((await request(id, {}, 'VIEWER')).statusCode, 403)
    assert.equal((await request(id + '?host=other.example')).statusCode, 400)
    for (const bad of [
      { port: 443 },
      { host: 'other.example' },
      { server: 'resolver.example' },
      { record: 'ANY' },
      { command: 'diagnose' },
      { rejectUnauthorized: false },
    ]) {
      const res = await request(id, bad)
      assert.equal(res.statusCode, 400)
      assert.doesNotMatch(res.body, /example|diagnose/)
    }
    assert.equal((await request(id + '/preview', { id: 'ONE-1', version: 1 })).statusCode, 422)
  }
  assert.equal((await request('elsewhere')).statusCode, 404)
  assert.equal(cert.options.length, 0)
  assert.equal(dns.calls.length, 0)
  assert.equal(store.count('ONE', 'probe'), 0)
  const checked = await request('cert')
  assert.equal(checked.statusCode, 200)
  assert.equal(checked.json().status, 'healthy')
  const records = await request('records', {}, 'REVIEWER')
  assert.equal(records.statusCode, 200)
  assert.deepEqual(records.json().domain, { type: 'dns', record: 'A', matched: 2 })
  assert.equal(cert.options[0]?.servername, cert.host)
  assert.deepEqual(dns.calls, [{ name: dns.host + '.', record: 'A' }])
  const summary = await app.inject({ url: base + '/workspace', headers: headers('VIEWER') })
  assert.equal(summary.statusCode, 200)
  assert.equal(summary.json().resources[0].manual, 'healthy')
  assert.match(summary.json().resources[1].latest.summary, /2 条记录/)
  assert.doesNotMatch(
    checked.body + records.body + summary.body,
    /orders\.example|192\.0\.2\.|BEGIN CERTIFICATE|127\.0\.0\.1/,
  )
})
