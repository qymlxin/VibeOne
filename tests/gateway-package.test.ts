import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { resolveHost } from '../apps/deployer/runtime/profile.ts'
import { stageBundle } from '../apps/deployer/runtime/bundles.ts'
import { packTraffic } from '../apps/deployer/runtime/traffic.ts'
import { stagedTraffic } from '../apps/deployer/runtime/gateway.ts'
import {
  buildTemplate,
  unwrapTemplate,
  routeDraft,
  proposedRoutes,
} from '../packages/contracts/gateway-rules.ts'
function cli(...args: string[]) {
  const result = spawnSync(
    process.execPath,
    ['--experimental-strip-types', 'apps/deployer/runtime/main.ts', ...args],
    { encoding: 'utf8', timeout: 10000 },
  )
  assert.equal(result.status, 0, result.stderr)
  return result.stdout.trim()
}

for (const multi of [true, false])
  test(
    'CI packs only the reviewed ' +
      (multi ? 'multi' : 'single') +
      '-path file and the receiver exports a verified reference without private details',
    async (t) => {
      const root = await mkdtemp(join(tmpdir(), 'vo-gateway-ci-'))
      t.after(() => rm(root, { recursive: true, force: true }))
      const host = JSON.parse(await readFile('deploy/examples/runtime/traefik.json', 'utf8'))
      host.profile.home = root
      if (multi)
        host.profile.paths = [
          { prefix: '/orders/', pools: ['blue', 'green'] },
          { prefix: '/orders/admin/', pools: ['green'] },
        ]
      const { profile, spec } = resolveHost(host)
      if (!('pools' in profile)) throw Error()
      await writeFile(join(root, 'config.json'), JSON.stringify(host))
      const traffic = [{ pool: 'blue', weight: 100 }]
      const file = multi
        ? {
            routes: [
              { prefix: '/orders/', traffic },
              { prefix: '/orders/admin/', traffic: [{ pool: 'green', weight: 100 }] },
            ],
          }
        : { traffic }
      const template = join(root, 'orders.traffic.json'),
        candidate = join(root, 'orders.json')
      const starter = buildTemplate(spec, profile, file)
      await writeFile(template, JSON.stringify(starter))
      await writeFile(candidate, JSON.stringify(file))
      const layout = join(root, 'old')
      const before = cli('pack-route', template, candidate, layout)
      const archive = await stageBundle(layout, join(root, 'releases'), before)
      assert.deepEqual(await readdir(archive), ['routes'])
      assert.deepEqual(await readdir(join(archive, 'routes')), ['orders.json'])
      const exported = cli('traffic', root, before)
      assert.doesNotMatch(
        exported,
        /127\.0\.0\.1|9101|\/srv|delivery\.example|credentials|home|"file"/,
      )
      const actual = unwrapTemplate(JSON.parse(exported), 'SHOP')
      assert.deepEqual(actual, { ...starter, digest: before })
      await writeFile(template, exported)
      const next = join(root, 'next')
      await assert.rejects(packTraffic(template, candidate, next), /unchanged/)
      await writeFile(candidate, JSON.stringify({ ...file, privateKey: 'ignored?' }))
      await assert.rejects(packTraffic(template, candidate, next))
      const draft = routeDraft(actual)
      draft.paths[0]!.weights = ['75', '25']
      const revised = proposedRoutes(actual, draft.paths)
      await writeFile(candidate, JSON.stringify(revised.file))
      const linked = join(root, 'linked.json')
      await symlink(candidate, linked)
      await assert.rejects(packTraffic(template, linked, next))
      const after = cli('pack-route', template, candidate, next)
      assert.notEqual(after, before)
      await assert.rejects(packTraffic(template, candidate, next), /EEXIST/)
      assert.equal(await packTraffic(template, candidate, join(root, 'other')), after)
      await stageBundle(next, join(root, 'releases'), after)
      assert.deepEqual(await stagedTraffic(profile, after), { digest: after, ...revised.file })
      const invalid = spawnSync(
        process.execPath,
        ['--experimental-strip-types', 'apps/deployer/runtime/main.ts', 'traffic', root, 'bogus'],
        { encoding: 'utf8' },
      )
      assert.equal(invalid.status, 1)
      assert.equal(invalid.stdout, '')
      assert.ok(!invalid.stderr.includes(root))
    },
  )

test('the published three-path example produces the documented deterministic digests', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'vo-gateway-example-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dir = 'deploy/examples/runtime/multi/'
  const load = async (name: string) => JSON.parse(await readFile(dir + name + '.json', 'utf8'))
  const { spec, profile } = resolveHost(await load('config'))
  if (!('pools' in profile)) throw Error()
  const prefix = 'deploy/examples/runtime/prefix/'
  const alternate = resolveHost(JSON.parse(await readFile(prefix + 'config.json', 'utf8')))
  if (!('pools' in alternate.profile)) throw Error()
  assert.equal(
    alternate.spec.runtime.profile,
    'sha256:2ed4f80c6b9c60aa7d016f881c94da49ea793a54d1d9ca466ae71b04d0043853',
  )
  assert.notEqual(alternate.spec.runtime.profile, spec.runtime.profile)
  const mixed = prefix + 'orders.traffic.json'
  assert.deepEqual(
    JSON.parse(await readFile(mixed, 'utf8')),
    buildTemplate(alternate.spec, alternate.profile, await load('orders')),
  )
  const template = dir + 'orders.traffic.json'
  assert.deepEqual(await load('orders.traffic'), buildTemplate(spec, profile, await load('orders')))
  for (const [part, name, expected] of [
    ['', 'first', '8024dcdc8d17bdd8f5067ff51f060b7d5a54658837720c1b6cbcb3d4882733e0'],
    ['candidate/', 'next', '1dde08a9f016352476f0ecf279b9b33408438463bcb4d36b281f31a479af9d78'],
  ] as const) {
    const layout = join(root, name)
    const digest = await packTraffic(template, dir + part + 'orders.json', layout)
    assert.equal(digest, 'sha256:' + expected)
    await stageBundle(layout, join(root, 'releases'), digest)
    const installed = await stagedTraffic({ ...profile, home: root }, digest)
    assert.deepEqual(installed.routes, (await load(part + 'orders')).routes)
    const identical = await packTraffic(
      mixed,
      dir + part + 'orders.json',
      join(root, name + '-prefix'),
    )
    assert.equal(identical, digest)
    assert.deepEqual(await stagedTraffic({ ...alternate.profile, home: root }, digest), {
      ...installed,
      stripPrefixes: ['/orders/', '/billing/'],
    })
  }
})
