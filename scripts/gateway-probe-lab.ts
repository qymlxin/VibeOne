// Local HTTP only. No proxy manager, deployment writes or external destinations.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gatewayLimits, runtimeReadMs } from '../packages/contracts/runtime.ts'
import { loadConfig } from '../apps/server/config.ts'
import { measure } from '../apps/server/probes.ts'
import { serveReceiver } from '../apps/deployer/listener.ts'
import { inspectHost } from '../apps/deployer/runtime/engine.ts'
import { gatewayDriver, renderRoute } from '../apps/deployer/runtime/gateway.ts'
import { packBundle, stageBundle } from '../apps/deployer/runtime/bundles.ts'
import { resolveHost } from '../apps/deployer/runtime/profile.ts'
import { server, until } from './runtime-lab-support.ts'

if (process.argv.length !== 2) throw Error('The local gateway exercise takes no arguments')
const root = await mkdtemp(join(tmpdir(), 'vo-gateways-requests-'))
const close: Array<() => Promise<void>> = []
const host = 'orders.example'
const indices = Array.from({ length: 8 }, (_, i) => i)
let version = ''
type Mode = 'overlap' | 'disjoint' | 'stall' | 'cancel' | 'wrong-marker' | 'read'
function observation(mode: Mode) {
  return { mode, calls: [] as string[], active: 0, peak: 0 }
}
let current = observation('overlap')
async function endpoint(id: string) {
  const target = await server((req, res) => {
    const run = current
    assert.equal(req.method, 'GET')
    assert.equal(req.headers.host, host)
    assert.ok(!req.headers.authorization)
    assert.match(req.url!, /^\/p[1-8]\/healthz$/)
    run.calls.push(id + req.url)
    run.active++
    run.peak = Math.max(run.active, run.peak)
    let timer: NodeJS.Timeout | undefined
    res.once('close', () => {
      run.active--
      clearTimeout(timer)
    })
    if (run.mode === 'stall' || run.mode === 'cancel') return
    if (id === 'live') {
      res.setHeader('x-vibeone-release', version)
      res.setHeader('x-vibeone-route', run.mode === 'wrong-marker' ? 'r9' : 'r' + req.url![2])
    }
    const delay = run.mode === 'overlap' ? 1200 : run.mode === 'disjoint' ? 2300 : 5
    timer = setTimeout(() => res.writeHead(200).end(), delay)
  })
  close.push(target.close)
  return target.port
}

try {
  const pools: { pool: string; host: string; port: number }[] = []
  for (let i = 0; i < 16; i++)
    pools.push({ pool: 'peer' + i, host: '127.0.0.1', port: await endpoint('peer' + i) })
  const paths = indices.map((i) => ({
    prefix: '/p' + (i + 1) + '/',
    pools: pools.map((row) => row.pool),
  }))
  const address = (port: number) => 'http://127.0.0.1:' + port
  const business = await server((_req, res) =>
    res.writeHead(200, { 'content-type': 'text/plain' }).end('ok'),
  )
  close.push(business.close)
  const { spec, profile } = resolveHost({
    project: 'LAB',
    environment: 'test',
    workspace: address(business.port),
    package: 'orders',
    profile: {
      kind: 'traefik',
      entryPoint: 'web',
      name: 'orders',
      host,
      port: await endpoint('live'),
      pools,
      paths,
      home: root,
      file: join(root, 'site.yaml'),
    },
  })
  if (profile.kind !== 'traefik') throw Error('Invalid test policy')
  const source = join(root, 'src')
  await mkdir(join(source, 'routes'), { recursive: true })
  async function pin(start: number, heavy: number) {
    const traffic = indices.map((i) => ({
      pool: 'peer' + (i + start),
      weight: i === heavy ? 16 : 12,
    }))
    const routes = paths.map(({ prefix }) => ({ prefix, traffic }))
    await writeFile(join(source, 'routes/orders.json'), JSON.stringify({ routes }))
    const layout = join(root, 'oci-' + start + '-' + heavy)
    const digest = await packBundle(source, layout)
    await stageBundle(layout, join(root, 'releases'), digest)
    return digest
  }
  version = await pin(0, 0)
  const overlap = await pin(0, 1),
    disjoint = await pin(8, 1)
  await writeFile(profile.file, await renderRoute(profile, version))
  const driver = gatewayDriver(profile)
  const keys = { signingKey: randomUUID(), receiptKey: randomUUID(), token: randomUUID() }
  const service = await serveReceiver(
    0,
    {
      accept() {
        throw Error('Read only')
      },
    },
    () => {},
    {
      secrets: () => keys,
      read: (candidate, signal) => inspectHost(spec, driver, candidate, signal),
    },
  )
  close.push(service.close)
  assert.ok(service.address && typeof service.address !== 'string')
  const origin = address(service.address.port)
  const config = loadConfig(
    {
      users: [{ id: 'admin', key: 'USER_ADMIN' }],
      projects: [
        {
          id: 'LAB',
          name: 'Gateway check',
          members: [{ id: 'admin', name: 'Admin', roles: ['admin'] }],
          quality: {
            package: 'orders',
            source: 'https://ci.example/orders',
            required: ['unit'],
            key: 'BUILDS',
          },
          environments: [
            {
              id: 'test',
              name: 'Test',
              delivery: 'webhook',
              production: true,
              url: origin + '/deploy',
              signingKey: 'DEPLOY_SIGN',
              receiptKey: 'DEPLOY_RECEIPT',
              checks: ['gateway', 'business'],
            },
          ],
          resources: [
            {
              id: 'gateway',
              type: 'runtime',
              name: 'Gateway',
              url: origin + '/status',
              owner: 'Ops',
              target: spec.runtime,
              bearer: 'RUNTIME_READ',
              environment: 'test',
            },
            {
              id: 'business',
              type: 'http',
              name: 'Orders',
              url: address(business.port) + '/ready',
              owner: 'Ops',
              environment: 'test',
              acceptance: { kind: 'text', expected: 'ok' },
            },
          ],
        },
      ],
    },
    (name) =>
      name === 'RUNTIME_READ'
        ? keys.token
        : name === 'DEPLOY_SIGN'
          ? keys.signingKey
          : name === 'DEPLOY_RECEIPT'
            ? keys.receiptKey
            : randomUUID(),
  )
  const [gateway, external] = config.projects[0]!.resources
  assert.ok(gateway?.type === 'runtime' && external?.type === 'http')
  assert.equal((await measure(config, external)).status, 'healthy')
  for (const mode of ['overlap', 'disjoint', 'wrong-marker', 'stall', 'cancel', 'read'] as const) {
    current = observation(mode)
    const start = performance.now()
    if (mode === 'cancel') {
      const client = new AbortController()
      const inspecting: Promise<Response | undefined> = fetch(
        gateway.url + '?candidate=' + encodeURIComponent(overlap),
        {
          headers: { authorization: 'Bearer ' + keys.token },
          signal: client.signal,
        },
      ).catch(() => undefined)
      await until(async () => (current.active === gatewayLimits.concurrency ? true : undefined), 2)
      client.abort()
      assert.equal(await inspecting, undefined)
    } else {
      const candidate = mode === 'disjoint' ? disjoint : mode === 'read' ? undefined : overlap
      const result = await measure(config, gateway, version, candidate)
      if (mode === 'wrong-marker' || mode === 'stall') {
        assert.equal(result.status, 'unknown')
        assert.equal(result.runtime, undefined)
        if (mode === 'stall') assert.match(result.summary, /网关核验超时/)
      } else {
        assert.equal(result.status, 'healthy', result.summary)
        assert.equal(result.runtime?.candidate?.digest, candidate)
        const peers: typeof pools = mode === 'disjoint' ? pools : pools.slice(0, 8)
        const expected: string[] = paths.flatMap(({ prefix }) =>
          ['live', ...peers.map((p) => p.pool)].map((key) => key + prefix + 'healthz'),
        )
        assert.deepEqual(current.calls.sort(), expected.sort())
      }
    }
    const elapsed = Math.round(performance.now() - start)
    await until(async () => (current.active === 0 ? true : undefined), 2)
    assert.ok(current.peak <= gatewayLimits.concurrency)
    if (mode === 'disjoint')
      assert.ok(elapsed > runtimeReadMs && elapsed < gatewayLimits.workspacePreviewMs)
    else assert.ok(elapsed < runtimeReadMs)
    if (mode === 'cancel' || mode === 'stall')
      assert.equal(current.calls.length, gatewayLimits.concurrency)
    console.info('PASS', mode, current.calls.length, 'GETs, peak', current.peak, elapsed + ' ms')
  }
} finally {
  await Promise.allSettled(close.reverse().map((stop) => stop()))
  await rm(root, { recursive: true, force: true })
}
