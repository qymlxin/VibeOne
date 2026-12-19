import test from 'node:test'
import assert from 'node:assert/strict'
import { serveReceiver } from '../apps/deployer/listener.ts'
import { Conflict, Journal } from '../apps/deployer/journal.ts'
import { secrets, order } from './deployer-fixture.ts'
import { hostSpec, host, hostJob, priorDigest, nextDigest } from './runtime-fixture.ts'
import { deploymentReceipt } from '../packages/plugin-sdk/src/index.ts'
test('runtime reads use a separate bearer, reject ambiguous queries and cannot write', async (t) => {
  const params: (string | undefined)[] = []
  const service = await serveReceiver(
    0,
    {
      accept() {
        throw new Error('unexpected dispatch')
      },
    },
    () => {},
    {
      secrets,
      async read(candidate) {
        params.push(candidate)
        if (candidate === priorDigest) throw Error('private diagnostic')
        return {
          target: host,
          current: { digest: priorDigest },
          healthy: true,
          ...(candidate ? { candidate: { digest: candidate } } : {}),
        }
      },
    },
  )
  t.after(() => service.close())
  const address = service.address
  assert.ok(address && typeof address !== 'string')
  const url = 'http://127.0.0.1:' + address.port + '/status'
  const get = (query = '', key = secrets().token) =>
    fetch(url + query, { headers: { authorization: 'Bearer ' + key } })
  for (const key of [secrets().signingKey, secrets().receiptKey, '']) {
    assert.equal((await get('', key)).status, 401)
  }
  for (const extra of [
    '?candidate=latest',
    '?foo=bar',
    '?candidate=' + nextDigest + '&candidate=' + priorDigest,
  ]) {
    assert.equal((await get(extra)).status, 400)
  }
  assert.deepEqual(params, [])
  const read = await get()
  assert.equal(read.headers.get('cache-control'), 'no-store')
  assert.equal((await read.json()).current.digest, priorDigest)
  const result = await get('?candidate=' + encodeURIComponent(nextDigest))
  assert.equal((await result.json()).candidate.digest, nextDigest)
  assert.deepEqual(params, [undefined, nextDigest])
  const failure = await get('?candidate=' + priorDigest)
  assert.equal(failure.status, 503)
  assert.equal(await failure.text(), '')
})
test('one journal serializes only bound runtime changes and records the observed identity', (t) => {
  const log = new Journal(':memory:', hostSpec)
  t.after(() => log.close())
  assert.throws(() => log.reserve(order()), Conflict)
  assert.throws(() => log.reserve({ ...hostJob(), runtime: { ...host, name: 'foo' } }), Conflict)
  const job = hostJob(),
    { entry } = log.reserve(job)
  assert.throws(
    () =>
      log.move(entry, {
        state: 'applying',
        change: { previous: 'x', next: 'y', resourceVersion: '2', generation: 3 },
      }),
    Conflict,
  )
  const applying = log.move(entry, {
    state: 'applying',
    host: { identity: 'before', previous: priorDigest, next: nextDigest },
  })
  log.move(applying, {
    state: 'receipt',
    report: deploymentReceipt(job, true, 'ok'),
    appliedIdentity: 'after',
  })
  assert.equal(log.active()?.appliedIdentity, 'after')
  assert.equal(log.active()?.host?.previous, priorDigest)
})
