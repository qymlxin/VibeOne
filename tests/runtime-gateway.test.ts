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
import { profileConfig, type GateProfile } from '../apps/deployer/runtime/profile.ts'
const one = [{ pool: 'blue', weight: 100 }],
  two = [
    { pool: 'green', weight: 20 },
    { pool: 'blue', weight: 80 },
  ]
async function fixture(t: TestContext, kind: GateProfile['kind']) {
  const home = await mkdtemp(join(tmpdir(), 'vo-route-')),
    source = join(home, 'src')
  t.after(() => rm(home, { recursive: true, force: true }))
  await mkdir(join(source, 'routes'), { recursive: true })
  let seq = 0,
    marker = '',
    up = true
  async function bundle(data: unknown) {
    const layout = join(home, 'layout' + seq++)
    await writeFile(join(source, 'routes/orders.json'), JSON.stringify(data))
    const digest = await packBundle(source, layout)
    await stageBundle(layout, join(home, 'releases'), digest)
    return digest
  }
  const before = await bundle({ traffic: one }),
    next = await bundle({ traffic: two })
  const config = join(home, 'nginx.conf')
  await writeFile(config, 'http {}')
  marker = before
  const port = async (external: boolean) =>
    Number(
      new URL(
        await loopback(t, (req, res) => {
          assert.equal(req.url, '/api/healthz')
          assert.equal(req.headers.host, 'shop.example')
          if (external) res.setHeader('x-vibeone-release', marker)
          res.writeHead(up ? 200 : 503).end()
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
    bundle,
    marker: (v: string) => (marker = v),
    invalid: () => (valid = false),
    unsupported: () => (capable = false),
    offline: () => (up = false),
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
