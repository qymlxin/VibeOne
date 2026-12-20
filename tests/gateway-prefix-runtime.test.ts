import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveHost, type GateProfile } from '../apps/deployer/runtime/profile.ts'
import { currentMarker, routeIdentities } from '../apps/deployer/runtime/forwarding.ts'
import { sitePaths, renderSite } from '../apps/deployer/runtime/sites.ts'
import { gatewayDriver, renderRoute, stagedTraffic } from '../apps/deployer/runtime/gateway.ts'
import { packBundle, stageBundle } from '../apps/deployer/runtime/bundles.ts'
import { exportTraffic, packTraffic } from '../apps/deployer/runtime/traffic.ts'
import { allowedPaths } from '../packages/contracts/gateway-rules.ts'
import { selectedPrefixes } from '../packages/contracts/gateway-diff.ts'
import { runtimeReading, type RuntimeVersion } from '../packages/contracts/runtime.ts'
import { priorDigest } from './runtime-fixture.ts'
import { loopback } from './fixtures.ts'

const host = 'shop.example'
const traffic = [{ pool: 'blue', weight: 100 }]
const paths: NonNullable<GateProfile['paths']> = [
  { prefix: '/orders/', stripPrefix: true, pools: ['blue', 'green'] },
  { prefix: '/orders/admin/', pools: ['blue', 'green'] },
  { prefix: '/billing/', stripPrefix: true, pools: ['blue', 'green'] },
]
const routes = paths.map(({ prefix }) => ({ prefix, traffic }))
const stripPrefixes = ['/orders/', '/billing/']
const multi = { routes, digest: priorDigest, stripPrefixes }
const single = { digest: priorDigest, traffic, stripPrefixes: ['/orders/'] }
async function setup(kind: GateProfile['kind'], mixed: boolean) {
  const source = JSON.parse(await readFile('deploy/examples/runtime/' + kind + '.json', 'utf8'))
  Object.assign(
    source.profile,
    { host },
    mixed ? { prefix: '/', paths } : { prefix: '/orders/', stripPrefix: true },
  )
  return source
}
for (const kind of ['nginx', 'traefik', 'caddy', 'haproxy'] as const)
  test(
    kind + ' emits fixed whole-segment stripping, header replacement and preserving siblings',
    async () => {
      for (const mixed of [false, true]) {
        const { profile } = resolveHost(await setup(kind, mixed))
        assert.ok('pools' in profile)
        const version = mixed ? multi : single
        const rows = sitePaths(profile, version)
        assert.equal(rows.length, mixed ? 3 : 1)
        if (mixed) {
          assert.equal(rows[0]!.forwardedPrefix, null)
          assert.equal(rows[0]!.prefix, '/orders/admin/')
        }
        const code = renderSite(profile, version)
        const target = rows.find((r) => r.prefix === '/orders/')!
        assert.match(target.marker!, /^r1s[0-9a-f]{16}$/)
        assert.ok(code.includes(target.marker!))
        assert.ok(currentMarker(target.marker, target.marker))
        assert.equal(currentMarker(undefined, target.marker), false)
        assert.equal(currentMarker(undefined, 'legacy-application'), true)
        assert.equal(currentMarker('r1', target.marker), false)
        for (const key of [
          'X-Forwarded-Prefix',
          'X_Forwarded_Prefix',
          'X_Forwarded-Prefix',
          'X-Forwarded_Prefix',
        ])
          assert.ok(code.includes(key))
        if (kind === 'nginx') {
          assert.match(code, /location = \/orders \{/)
          assert.match(code, /location \^~ \/orders\/ \{/)
          assert.match(code, /proxy_set_header X-Forwarded-Prefix \/orders;/)
          assert.equal(code.match(/proxy_pass http:\/\/vo_\w+\/;/g)?.length, mixed ? 4 : 2)
          if (mixed) assert.equal(code.match(/proxy_set_header X-Forwarded-Prefix "";/g)?.length, 2)
        }
        if (kind === 'traefik') {
          const { routers, middlewares } = JSON.parse(code.slice(code.indexOf('\n') + 1)).http
          const name = 'vo_orders_' + target.marker
          assert.match(
            routers[name].rule,
            /Path\(\x60\/orders\x60\) \|\| PathPrefix\(\x60\/orders\/\x60\)/,
          )
          assert.deepEqual(routers[name].middlewares, [name + '-strip', name])
          assert.deepEqual(middlewares[name + '-strip'], { stripPrefix: { prefixes: ['/orders'] } })
          const headers = middlewares[name].headers.customRequestHeaders
          assert.equal(headers['X-Forwarded-Prefix'], '/orders')
          assert.equal(headers['X_Forwarded-Prefix'], '')
          if (mixed) {
            const sibling = 'vo_orders_' + rows[0]!.marker
            assert.deepEqual(routers[sibling].middlewares, [sibling])
            assert.ok(routers[sibling].priority > routers[name].priority)
            assert.equal(
              middlewares[sibling].headers.customRequestHeaders['X-Forwarded-Prefix'],
              '',
            )
          }
        }
        if (kind === 'caddy') {
          assert.ok(code.includes('path_regexp ' + target.marker + ' ^/orders(/|$)'))
          assert.match(code, /uri strip_prefix \/orders\s+reverse_proxy 127\.0\.0\.1/)
          assert.match(code, /header_up X-Forwarded-Prefix \/orders\n/)
          if (mixed) assert.match(code, /header_up -X-Forwarded-Prefix\n/)
        }
        if (kind === 'haproxy') {
          assert.ok(code.includes('path -m str /orders\n'))
          assert.ok(code.includes('http-request set-path / if { path -m str /orders }'))
          assert.ok(code.includes('http-request replace-path ^/orders/(.*)$ /\\1'))
          assert.ok(code.indexOf('http-request replace-path') > code.lastIndexOf('use_backend'))
          assert.match(code, /http-request set-header X-Forwarded-Prefix \/orders\n/)
          if (mixed) assert.match(code, /http-request del-header X-Forwarded-Prefix\n/)
        }
        for (const invalid of [undefined, ['/other/'], ['/']])
          assert.throws(
            () => renderSite(profile, { ...version, stripPrefixes: invalid }),
            /policy mismatch/,
          )
      }
    },
  )
test('a rebind changing one mount updates the active marker without including private hosts', async () => {
  const before = routeIdentities(paths)
  const other = structuredClone(paths)
  delete other[0]!.stripPrefix
  const after = routeIdentities(other)
  assert.notEqual(before[0]?.marker, after[0]?.marker)
  assert.notEqual(before[2]?.marker, after[2]?.marker)
  assert.equal(before[2]?.forwardedPrefix, '/billing')
})

test('the receiver checks live mappings and distinct upstream mount headers, stages and exports without extending OCI', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vo-gateways-prefix-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const src = join(root, 'src')
  await mkdir(join(src, 'routes'), { recursive: true })
  const input = join(src, 'routes/orders.json')
  const layout = join(root, 'layout')
  await writeFile(input, JSON.stringify({ routes }))
  const digest = await packBundle(src, layout)
  await stageBundle(layout, join(root, 'releases'), digest)
  const source = await setup('traefik', true)
  const calls: string[] = []
  let stale = false,
    down = false
  const identities = routeIdentities(source.profile.paths)
  async function serve(key: string) {
    const url = await loopback(t, async (req, res) => {
      assert.equal(req.headers.host, host)
      assert.equal(req.method, 'GET')
      const mount = req.headers['x-forwarded-prefix']
      calls.push([key, req.url, mount].join(' '))
      if (key === 'live') {
        const n = paths.findIndex((p) => p.prefix + 'healthz' === req.url)
        assert.ok(n >= 0)
        assert.equal(mount, undefined)
        res.setHeader('X-VibeOne-Release', digest)
        res.setHeader('X-VibeOne-Route', stale ? 'r' + (n + 1) : identities[n]!.marker!)
      } else {
        if (mount)
          assert.ok(['/orders', '/billing'].includes(String(mount)) && req.url === '/healthz')
        else assert.equal(req.url, '/orders/admin/healthz')
      }
      res.writeHead(down && key === 'green' && mount === '/billing' ? 503 : 200).end()
    })
    return Number(new URL(url).port)
  }
  const file = join(root, 'orders.yaml')
  const peers = []
  for (const pool of ['blue', 'green'])
    peers.push({ pool, host: '127.0.0.1', port: await serve(pool) })
  Object.assign(source.profile, { home: root, port: await serve('live'), pools: peers, file })
  const { spec, profile } = resolveHost(source)
  assert.ok('pools' in profile)
  assert.deepEqual(selectedPrefixes(allowedPaths(profile)), stripPrefixes)
  const active: RuntimeVersion = { digest, routes, stripPrefixes }
  const before = await renderRoute(profile, digest)
  await writeFile(file, before)
  const template = await exportTraffic(spec, profile, digest)
  assert.deepEqual(selectedPrefixes(template.paths), stripPrefixes)
  assert.equal(template.digest, digest)
  assert.doesNotMatch(JSON.stringify(template), /127\.0\.0\.1|healthz|\.yaml/)
  const templateFile = join(root, 'template.json')
  await writeFile(templateFile, JSON.stringify(template))
  const changes = {
    routes: routes.map((r) => ({
      ...r,
      traffic: [
        { pool: 'blue', weight: 30 },
        { pool: 'green', weight: 70 },
      ],
    })),
  }
  await writeFile(input, JSON.stringify({ ...changes, stripPrefixes }))
  const next = join(root, 'next')
  await assert.rejects(packTraffic(templateFile, input, next))
  await writeFile(input, JSON.stringify(changes))
  const after = await packTraffic(templateFile, input, next)
  const installed = await stageBundle(next, join(root, 'releases'), after)
  assert.deepEqual(
    JSON.parse(await readFile(join(installed, 'routes/orders.json'), 'utf8')),
    changes,
  )
  const candidate = await stagedTraffic(profile, after)
  assert.deepEqual(candidate, { digest: after, ...changes, stripPrefixes })
  const driver = gatewayDriver(profile)
  const preview = await driver.preview!(after)
  assert.equal(preview.previous.healthy, true)
  assert.deepEqual(preview.previous.current, active)
  assert.deepEqual(preview.candidate, candidate)
  runtimeReading.parse({ target: spec.runtime, current: active, candidate, healthy: true })
  assert.deepEqual(
    calls.sort(),
    [
      ...paths.map((p) => 'live ' + p.prefix + 'healthz '),
      ...['blue', 'green'].flatMap((key) => [
        key + ' /healthz /billing',
        key + ' /healthz /orders',
        key + ' /orders/admin/healthz ',
      ]),
    ].sort(),
  )
  stale = true
  assert.equal((await driver.read()).healthy, false)
  await assert.rejects(driver.preview!(after))
  stale = false
  down = true
  await assert.rejects(driver.preview!(after))
  assert.equal(await readFile(file, 'utf8'), before)
  down = false
  assert.equal((await driver.read()).healthy, true)
})
