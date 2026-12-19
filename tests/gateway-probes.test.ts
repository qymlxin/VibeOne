import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { gatewayProbes } from '../apps/deployer/runtime/gateway-probes.ts'
import { profileConfig, type GateProfile } from '../apps/deployer/runtime/profile.ts'
import { gatewayLimits, type RuntimeVersion } from '../packages/contracts/runtime.ts'
import { priorDigest, nextDigest } from './runtime-fixture.ts'

const pools = Array.from({ length: 16 }, (_, i) => ({
  pool: 'pool' + i,
  host: '127.0.0.1',
  port: 9100 + i,
}))
const paths = Array.from({ length: 8 }, (_, i) => ({
  prefix: '/p' + (i + 1) + '/',
  pools: pools.map((p) => p.pool),
}))
const profile = profileConfig.parse({
  kind: 'traefik',
  name: 'orders',
  home: '/srv/gateway',
  file: '/srv/site.yaml',
  host: 'orders.example',
  entryPoint: 'web',
  pools,
  paths,
  port: 9031,
}) as GateProfile
function version(start: number, digest: string): RuntimeVersion {
  return {
    digest,
    routes: paths.map(({ prefix }) => ({
      prefix,
      traffic: pools
        .slice(start, start + 8)
        .map(({ pool }, i) => ({ pool, weight: i === 0 ? 16 : 12 })),
    })),
  }
}
const current = version(0, priorDigest)
const response = (path: string) => ({ healthy: true, release: priorDigest, route: 'r' + path[2] })

test('one fresh check per authorized path and peer, independent live markers and exact host', async () => {
  const calls: string[] = []
  const check = gatewayProbes(profile, async (port, path, host, address) => {
    assert.equal(host, profile.host)
    assert.equal(address, '127.0.0.1')
    assert.match(path, /^\/p[1-8]\/healthz$/)
    calls.push(port + path)
    return response(path)
  })
  for (const start of [0, 4, 8]) {
    calls.length = 0
    const candidate = version(start, nextDigest)
    assert.equal(await check({ current, candidate }), 'passed')
    const expected = paths.flatMap(({ prefix }) =>
      [profile.port, ...pools.slice(0, 8 + start).map((p) => p.port)].map(
        (port) => port + prefix + 'healthz',
      ),
    )
    assert.deepEqual(calls.sort(), expected.sort())
    assert.equal(calls.length, 72 + 8 * start)
  }
})
test('a live listener sharing an endpoint with a peer still checks each required marker', async () => {
  const same = { ...profile, port: pools[0]!.port }
  let calls = 0
  const check = gatewayProbes(same, async (_port, path) => {
    calls++
    return response(path)
  })
  assert.equal(await check({ current, candidate: version(0, nextDigest) }), 'passed')
  assert.equal(calls, 72)
  for (const wrong of [
    { release: nextDigest },
    { route: 'r99' },
    { release: undefined, route: undefined },
  ]) {
    const bad = gatewayProbes(same, async (port, path) => ({
      ...response(path),
      ...(port === same.port && path.startsWith('/p6/') ? wrong : {}),
    }))
    assert.equal(await bad({ current, candidate: version(0, nextDigest) }), 'failed')
  }
})
test('the queue fills a free slot without waiting for the slowest peer in its batch', async () => {
  let count = 0,
    release!: () => void
  const wait = new Promise<void>((resolve) => {
    release = resolve
  })
  const check = gatewayProbes(profile, async (_port, path) => {
    count++
    if (count === 1) await wait
    else await nextTurn()
    return response(path)
  })
  const task = check({ current })
  try {
    for (let turn = 0; turn < 8; turn++) await nextTurn()
    assert.ok(count > gatewayLimits.concurrency)
  } finally {
    release()
  }
  assert.equal(await task, 'passed')
})
test('concurrent inspection and deployment share capacity, cancellation releases waiting and active work', async () => {
  let active = 0,
    peak = 0,
    calls = 0,
    stall = true
  const check = gatewayProbes(profile, async (_port, path, _host, _addr, signal) => {
    active++
    calls++
    peak = Math.max(peak, active)
    try {
      if (stall)
        await new Promise<void>((done) =>
          signal!.addEventListener('abort', () => done(), { once: true }),
        )
      else await nextTurn()
      return response(path)
    } finally {
      active--
    }
  })
  const first = new AbortController(),
    second = new AbortController()
  const reading = check({ current }, first.signal)
  const queued = check({ current, candidate: version(8, nextDigest) }, second.signal)
  await nextTurn()
  assert.equal(active, 16)
  second.abort()
  await assert.rejects(queued, { name: 'AbortError' })
  assert.equal(active, 16)
  first.abort()
  await assert.rejects(reading, { name: 'AbortError' })
  assert.equal(active, 0)
  assert.equal(calls, 16)
  stall = false
  const results = await Promise.all([
    check({ current }),
    check({ current, candidate: version(8, nextDigest) }),
  ])
  assert.deepEqual(results, ['passed', 'passed'])
  assert.equal(peak, 16)
  assert.equal(calls, 16 + 72 + 136)
})
test('abort all outstanding requests on first mismatch and reject invalid candidate before any read', async () => {
  let calls = 0,
    cancelled = 0
  const check = gatewayProbes(profile, async (_port, _path, _host, _address, signal) => {
    if (++calls === 1) return { healthy: false, timedOut: true }
    await new Promise<void>((done) =>
      signal!.addEventListener('abort', () => done(), { once: true }),
    )
    cancelled++
    return { healthy: false }
  })
  const invalid = version(0, nextDigest)
  invalid.routes![4]!.traffic[0]!.pool = 'unauthorized'
  await assert.rejects(check({ current, candidate: invalid }))
  assert.equal(calls, 0)
  assert.equal(await check({ current }), 'timeout')
  assert.equal(calls, 16)
  assert.equal(cancelled, 15)
})
