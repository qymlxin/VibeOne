import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { chmod, mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { loopback } from './fixtures.ts'
import { packBundle, stageBundle, hash } from '../apps/deployer/runtime/bundles.ts'
import { gatewayDriver, renderRoute } from '../apps/deployer/runtime/gateway.ts'
import { Unchanged } from '../apps/deployer/runtime/platform.ts'
import { resolveHost, profileConfig, type GateProfile } from '../apps/deployer/runtime/profile.ts'
const one = [{ pool: 'blue', weight: 100 }],
  two = [
    { pool: 'green', weight: 20 },
    { pool: 'blue', weight: 80 },
  ]
async function fixture(t: TestContext, kind: GateProfile['kind'], multi = false) {
  const home = await mkdtemp(join(tmpdir(), 'vo-route-')),
    source = join(home, 'src')
  t.after(() => rm(home, { recursive: true, force: true }))
  await mkdir(join(source, 'routes'), { recursive: true })
  let seq = 0,
    marker = '',
    up = true,
    misdirected = false,
    unavailable = ''
  async function bundle(data: unknown) {
    const layout = join(home, 'layout' + seq++)
    await writeFile(join(source, 'routes/orders.json'), JSON.stringify(data))
    const digest = await packBundle(source, layout)
    await stageBundle(layout, join(home, 'releases'), digest)
    return digest
  }
  const admin = { prefix: '/api/admin/', traffic: [{ pool: 'green', weight: 100 }] }
  const data = (traffic: typeof one) =>
    multi ? { routes: [{ prefix: '/api/', traffic }, admin] } : { traffic }
  const before = await bundle(data(one)),
    next = await bundle(data(two))
  const config = join(home, 'nginx.conf')
  await writeFile(config, 'http {}')
  marker = before
  const requests: string[] = []
  let onRead: (() => Promise<void>) | undefined
  const port = async (external: boolean) =>
    Number(
      new URL(
        await loopback(t, async (req, res) => {
          requests.push((external ? 'listener' : 'upstream') + req.url)
          if (onRead) {
            const action = onRead
            onRead = undefined
            await action()
          }
          const nested = multi && req.url === '/api/admin/healthz'
          if (!nested) assert.equal(req.url, '/api/healthz')
          assert.equal(req.headers.host, 'shop.example')
          if (external) res.setHeader('x-vibeone-release', marker)
          if (external && multi)
            res.setHeader('x-vibeone-route', nested && !misdirected ? 'r2' : 'r1')
          res.writeHead(up && (external || unavailable !== req.url) ? 200 : 503).end()
        }),
      ).port,
    )
  const file = join(
    home,
    kind === 'nginx'
      ? 'managed.conf'
      : kind === 'caddy'
        ? 'site.caddyfile'
        : kind === 'haproxy'
          ? 'site.cfg'
          : 'managed.yaml',
  )
  const profile = profileConfig.parse({
    kind,
    home,
    name: 'orders',
    port: await port(true),
    host: 'shop.example',
    prefix: '/api/',
    ...(multi
      ? {
          paths: [
            { prefix: '/api/', pools: ['blue', 'green'] },
            { prefix: '/api/admin/', pools: ['green'] },
          ],
        }
      : {}),
    file,
    pools: [
      { pool: 'blue', host: '127.0.0.1', port: await port(false) },
      { pool: 'green', host: '127.0.0.1', port: await port(false) },
    ],
    ...(kind === 'nginx'
      ? { config, checksum: hash('http {}') }
      : kind === 'traefik'
        ? { entryPoint: 'web' }
        : {}),
  }) as GateProfile
  if (kind === 'caddy') {
    const server = createServer()
    const file = join(home, 'caddy-admin.sock')
    server.listen(file)
    await once(server, 'listening')
    t.after(() => {
      server.close()
    })
    await chmod(file, 0o600)
  }
  const baseline = await renderRoute(profile, before)
  await writeFile(file, baseline)
  const commands: string[] = []
  let valid = true,
    capable = true
  const driver = gatewayDriver(profile, async (program, args) => {
    commands.push(program + ' ' + args.join(' '))
    if (args[0] === 'list-modules')
      return capable
        ? 'http.reverse_proxy.selection_policies.weighted_round_robin'
        : 'http.reverse_proxy.selection_policies.round_robin'
    if (program === 'systemctl' && args.includes('is-active')) return 'active'
    if (program === 'systemctl' && args.includes('show')) return capable ? 'yes' : 'no'
    if (!valid) throw Error('private config')
    return ''
  })
  return {
    driver,
    profile,
    file,
    before,
    next,
    baseline,
    config,
    commands,
    requests,
    duringRead: (action: () => Promise<void>) => {
      onRead = action
    },
    bundle,
    marker: (v: string) => (marker = v),
    invalid: () => (valid = false),
    unsupported: () => (capable = false),
    offline: () => (up = false),
    wrongPath: (value: boolean) => (misdirected = value),
    peerDown: (path: string) => (unavailable = path),
  }
}
const signal = new AbortController().signal
for (const kind of ['nginx', 'traefik', 'caddy', 'haproxy'] as const)
  test(
    kind +
      ' weighted routes are limited to named upstreams and require identical file and live traffic markers',
    async (t) => {
      const s = await fixture(t, kind)
      for (const data of [
        { traffic: one, script: 'extra' },
        { traffic: [{ pool: 'other', weight: 100 }] },
        { traffic: [{ pool: 'blue', weight: 20 }] },
      ]) {
        await assert.rejects(s.driver.candidate(await s.bundle(data)))
      }
      const before = await s.driver.read()
      assert.equal(before.healthy, true)
      const after = await s.driver.candidate(s.next)
      assert.deepEqual(after.traffic, two)
      await s.driver.apply(before, after, signal)
      const actual = await readFile(s.file, 'utf8')
      assert.equal(actual, await renderRoute(s.profile, s.next))
      if (kind === 'traefik') {
        const route = JSON.parse(actual.slice(actual.indexOf('\n'))).http
        assert.equal(route.routers.vo_orders.rule, 'Host(`shop.example`) && PathPrefix(`/api/`)')
        assert.equal(route.services.vo_orders.weighted.services[1].weight, 80)
        assert.deepEqual(s.commands, [])
      } else if (kind === 'caddy') {
        assert.match(actual, /lb_policy weighted_round_robin 1 4/)
        assert.ok(
          s.commands
            .at(-1)
            ?.startsWith(
              'caddy reload --config ' + s.file + ' --adapter caddyfile --address unix/',
            ),
        )
      } else if (kind === 'haproxy') {
        assert.match(actual, / weight 20/)
        assert.equal(s.commands.at(-1), 'systemctl --user reload orders.service')
      } else {
        assert.match(actual, /weight=20;/)
        assert.ok(actual.includes('location / { return 404; }'))
        const root = await renderRoute({ ...s.profile, prefix: '/' }, s.next)
        assert.ok(!root.includes('location / { return 404; }'))
        assert.ok(root.includes('location ^~ / {'))
        assert.deepEqual(s.commands, ['nginx -t -c ' + s.config, 'nginx -s reload -c ' + s.config])
      }
      assert.equal((await s.driver.read()).healthy, false)
      s.marker(s.next)
      const changed = await s.driver.read()
      assert.equal(changed.healthy, true)
      s.offline()
      assert.equal((await s.driver.read()).healthy, false)
      await assert.rejects(s.driver.candidate(s.before))
      await writeFile(s.file, actual + '# different\n')
      await assert.rejects(s.driver.read(), /drift/)
    },
  )
test('invalid nginx syntax restores previous managed bytes without reloading', async (t) => {
  const s = await fixture(t, 'nginx')
  s.invalid()
  const before = await s.driver.read(),
    after = await s.driver.candidate(s.next)
  await assert.rejects(s.driver.apply(before, after, signal), Unchanged)
  assert.deepEqual(s.commands, ['nginx -t -c ' + s.config])
  assert.equal(await readFile(s.file, 'utf8'), s.baseline)
  await writeFile(s.config, 'drift')
  await assert.rejects(s.driver.read(), /revision/)
})

for (const kind of ['caddy', 'haproxy'] as const) {
  test(
    kind + ' blocks an unsupported plan before writing and restores rejected native configs',
    async (t) => {
      const s = await fixture(t, kind)
      const before = await s.driver.read(),
        after = await s.driver.candidate(s.next)
      s.invalid()
      await assert.rejects(s.driver.apply(before, after, signal), Unchanged)
      assert.equal(await readFile(s.file, 'utf8'), s.baseline)
      s.unsupported()
      await assert.rejects(s.driver.candidate(s.next), /weighted_round_robin|reload action/)
      await assert.rejects(
        s.driver.apply(before, after, signal),
        /weighted_round_robin|reload action/,
      )
      assert.equal(await readFile(s.file, 'utf8'), s.baseline)
      assert.ok(!s.commands.some((cmd) => cmd.includes(' reload ')))
    },
  )
}

for (const kind of ['nginx', 'traefik', 'caddy', 'haproxy'] as const)
  test(
    kind +
      ' verifies separate path markers, path-specific upstream readiness and atomic multi-path rollback',
    async (t) => {
      const s = await fixture(t, kind, true)
      const before = await s.driver.read()
      assert.equal(before.healthy, true)
      assert.deepEqual(
        before.current.routes?.map((r) => r.prefix),
        ['/api/', '/api/admin/'],
      )
      assert.equal(before.current.traffic, undefined)
      s.wrongPath(true)
      assert.equal((await s.driver.read()).healthy, false)
      s.wrongPath(false)
      s.peerDown('/api/admin/healthz')
      assert.equal((await s.driver.read()).healthy, false)
      await assert.rejects(s.driver.candidate(s.next), /Unavailable upstream/)
      s.peerDown('')
      for (const v of [
        { traffic: one },
        {
          routes: [
            { prefix: '/api/', traffic: one },
            { prefix: '/api/admin/', traffic: two },
          ],
        },
        {
          routes: [
            { prefix: '/api/', traffic: one },
            { prefix: '/api/test/', traffic: one },
          ],
        },
      ])
        await assert.rejects(s.driver.candidate(await s.bundle(v)))
      const next = await s.driver.candidate(s.next)
      assert.deepEqual(next.routes?.[0]?.traffic, two)
      await s.driver.apply(before, next, signal)
      const bytes = await readFile(s.file, 'utf8')
      assert.equal(bytes, await renderRoute(s.profile, s.next))
      if (kind === 'nginx') {
        assert.match(bytes, /location = \/api\/admin \{/)
        assert.match(bytes, /location \^~ \/api\/admin\/ \{/)
        assert.match(bytes, /proxy_hide_header X-VibeOne-Route/)
        assert.match(bytes, /location \/ \{ return 404; \}/)
      } else if (kind === 'caddy') {
        assert.ok(bytes.indexOf('reverse_proxy @r2') < bytes.indexOf('reverse_proxy @r1'))
        assert.ok(bytes.includes('path_regexp r2 ^/api/admin(/|$)'))
      } else if (kind === 'haproxy') {
        assert.ok(
          bytes.indexOf('use_backend vo_orders_r2') < bytes.indexOf('use_backend vo_orders_r1'),
        )
        assert.ok(bytes.includes('acl approved_r2 path -m str /api/admin'))
      } else {
        const { routers, services } = JSON.parse(bytes.slice(bytes.indexOf('\n'))).http
        assert.ok(routers.vo_orders_r2.priority > routers.vo_orders_r1.priority)
        assert.ok(routers.vo_orders_r2.rule.includes('Path(\x60/api/admin\x60)'))
        assert.equal(services.vo_orders_r2.weighted.services.length, 1)
        assert.equal(services.vo_orders_r1.weighted.services.length, 2)
      }
      assert.equal((await s.driver.read()).healthy, false)
      s.marker(s.next)
      const deployed = await s.driver.read()
      assert.equal(deployed.healthy, true)
      await s.driver.apply(deployed, await s.driver.candidate(s.before), signal)
      s.marker(s.before)
      assert.equal((await s.driver.read()).healthy, true)
      assert.equal(await readFile(s.file, 'utf8'), s.baseline)
      if (kind !== 'traefik') {
        s.invalid()
        await assert.rejects(s.driver.apply(await s.driver.read(), next, signal), Unchanged)
        assert.equal(await readFile(s.file, 'utf8'), s.baseline)
      }
    },
  )

test('existing single-path policy fingerprints and managed bytes stay identical to release fixtures', async (t) => {
  const reference = {
    nginx: [
      'd02d8599ee20c2f1813df8403b4f93876464cd058859d3f0f5efe832df8ff7c3',
      'e3b1bee2d1c01ad8961835ac23a0d5da8176a48d8dac55823964296938735c8a',
    ],
    traefik: [
      'fc6d79a25372e39fb2029036e68f712e851b0de81cdb6af16e23e9ac261af433',
      'c58ad78e42c05fe3ad908d606da0979ee5d84535c9da00ac41e0b56bd375e84a',
    ],
    caddy: [
      '12d0f3ecd4d3f4f5ebc5ceef36294943f39271d81a4562389eba3440a66e08ee',
      'b9edfb033916669d074c8b02ff56dc51c2d9116ef6124ddd311187fd653be7bf',
    ],
    haproxy: [
      'a5cadf5a23d39540bf7c1fb915d9fe591c993e70cecbe91d2544419c3c2e822f',
      '6ea879e7fe444315f63d870f31cec726cdffd31fa3fa303bb8513fbd94c130bf',
    ],
  }
  const home = await mkdtemp(join(tmpdir(), 'vo-legacy-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const input = join(home, 'src')
  await mkdir(join(input, 'routes'), { recursive: true })
  await writeFile(
    join(input, 'routes/orders.json'),
    await readFile('deploy/examples/runtime/routes/orders.json'),
  )
  const layout = join(home, 'oci'),
    digest = await packBundle(input, layout)
  await stageBundle(layout, join(home, 'releases'), digest)
  for (const [kind, [identity, expected]] of Object.entries(reference)) {
    const { spec, profile } = resolveHost(
      JSON.parse(await readFile('deploy/examples/runtime/' + kind + '.json', 'utf8')),
    )
    assert.equal(spec.runtime.profile, 'sha256:' + identity)
    if (!('pools' in profile)) throw Error()
    const bytes = (await renderRoute({ ...profile, home }, digest)).replaceAll(home, profile.home)
    assert.equal(hash(bytes), 'sha256:' + expected)
  }
})

for (const kind of ['nginx', 'traefik', 'caddy', 'haproxy'] as const) {
  test(
    kind +
      ' combines preview reads but rechecks all active markers and newly authorized peers before a write',
    async (t) => {
      const s = await fixture(t, kind, true)
      await assert.rejects(s.driver.preview!(s.before), /baseline/)
      await assert.rejects(s.driver.preview!(s.next, signal, s.next), /baseline/)
      assert.equal(s.requests.length, 0)
      const expected = [
        'listener/api/admin/healthz',
        'listener/api/healthz',
        'upstream/api/admin/healthz',
        'upstream/api/healthz',
        'upstream/api/healthz',
      ].sort()
      const { previous, candidate } = await s.driver.preview!(s.next, signal, s.before)
      assert.equal(previous.healthy, true)
      assert.deepEqual(s.requests.splice(0).sort(), expected)
      s.wrongPath(true)
      await assert.rejects(s.driver.apply(previous, candidate, signal), Unchanged)
      assert.equal(await readFile(s.file, 'utf8'), s.baseline)
      s.wrongPath(false)
      s.requests.length = 0
      await s.driver.apply(previous, candidate, signal)
      assert.deepEqual(s.requests.sort(), expected)
      s.marker(s.next)
      s.wrongPath(true)
      const damaged = await s.driver.read()
      assert.equal(damaged.healthy, false)
      await s.driver.apply(damaged, await s.driver.candidate(s.before), signal)
      assert.equal(await readFile(s.file, 'utf8'), s.baseline)
    },
  )
}
test('preview detects generated file, base configuration and staged bundle changes during HTTP observation', async (t) => {
  for (const target of ['site', 'base', 'current', 'candidate', 'identity']) {
    const s = await fixture(t, 'nginx', true)
    const digest = target === 'current' ? s.before : s.next
    const file =
      target === 'site'
        ? s.file
        : target === 'base'
          ? s.config
          : join(s.profile.home, 'releases', digest.slice(7), 'routes/orders.json')
    s.duringRead(async () => {
      await chmod(file, 0o600)
      if (target !== 'identity') await writeFile(file, 'changed')
    })
    await assert.rejects(s.driver.preview!(s.next), /changed|revision/)
    assert.deepEqual(s.commands, [])
  }
})
test('caller cancellation clears the combined inspection and permits a fresh preview', async (t) => {
  const s = await fixture(t, 'traefik', true)
  const request = new AbortController()
  s.duringRead(async () => request.abort())
  await assert.rejects(s.driver.preview!(s.next, request.signal), { name: 'AbortError' })
  assert.equal((await s.driver.preview!(s.next)).previous.healthy, true)
  assert.deepEqual(s.commands, [])
})
