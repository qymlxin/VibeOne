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

test(
  'runtime inspection cancels on disconnect and shutdown, returns a private timeout and admits a fresh request',
  { timeout: 8000 },
  async (t) => {
    const gate = () => {
      let release!: () => void
      const wait = new Promise<void>((resolve) => {
        release = resolve
      })
      return { wait, release }
    }
    let mode = 'waiting',
      opened = gate(),
      aborted = gate(),
      closed = false
    const service = await serveReceiver(
      0,
      {
        accept() {
          throw Error('unexpected write')
        },
      },
      () => {},
      {
        secrets,
        async read(_digest, signal) {
          if (mode === 'waiting') {
            opened.release()
            await new Promise<void>((resolve) =>
              signal.addEventListener('abort', () => resolve(), { once: true }),
            )
            aborted.release()
            signal.throwIfAborted()
          }
          if (mode === 'timeout') throw new DOMException('private peer address', 'TimeoutError')
          return { target: host, current: { digest: priorDigest }, healthy: true }
        },
      },
    )
    t.after(async () => {
      if (!closed) await service.close()
    })
    const address = service.address
    assert.ok(address && typeof address !== 'string')
    const get = (signal?: AbortSignal) =>
      fetch('http://127.0.0.1:' + address.port + '/status', {
        headers: { authorization: 'Bearer ' + secrets().token },
        signal,
      })
    const controller = new AbortController()
    const request = get(controller.signal).catch(() => undefined)
    await opened.wait
    assert.equal((await get()).status, 503)
    controller.abort()
    await aborted.wait
    assert.equal(await request, undefined)
    mode = 'timeout'
    const timeout = await get()
    assert.equal(timeout.status, 504)
    assert.equal(await timeout.text(), '')
    mode = 'healthy'
    assert.equal((await get()).status, 200)
    mode = 'waiting'
    opened = gate()
    aborted = gate()
    const final = get().catch(() => undefined)
    await opened.wait
    await service.close()
    closed = true
    await aborted.wait
    assert.equal(await final, undefined)
  },
)
