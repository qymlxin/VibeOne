import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, mkdir, readlink, symlink, unlink, writeFile, rm } from 'node:fs/promises'
import { loopback } from './fixtures.ts'
import { resolveHost } from '../apps/deployer/runtime/profile.ts'
import { packBundle, stageBundle } from '../apps/deployer/runtime/bundles.ts'
import { processDriver } from '../apps/deployer/runtime/process.ts'
import { Unchanged } from '../apps/deployer/runtime/platform.ts'
const input = {
  project: 'ONE',
  environment: 'live',
  package: 'orders',
  workspace: 'https://app.example',
}
const profile = { kind: 'pm2', name: 'orders', home: '/srv/orders', port: 8181 }
test('profile fingerprint covers the operator policy and disallows arbitrary mutators', () => {
  const a = resolveHost({ ...input, profile })
  const b = resolveHost({ ...input, profile: { ...profile, probe: '/healthz' } })
  assert.deepEqual(a.spec.runtime, b.spec.runtime)
  for (const change of [
    { home: '/srv/other' },
    { port: 8001 },
    { kind: 'systemd' },
    { probe: '/ok' },
  ]) {
    assert.notEqual(
      resolveHost({ ...input, profile: { ...profile, ...change } }).spec.runtime.profile,
      a.spec.runtime.profile,
    )
  }
  for (const invalid of [
    { kind: 'shell' },
    { name: '--foo' },
    { name: 'all' },
    { home: './dir' },
    { home: '/tmp/../secret' },
    { probe: '//x?abc' },
    { port: 4320 },
    { args: ['other'] },
    { name: 'a.service' },
  ]) {
    assert.throws(() => resolveHost({ ...input, profile: { ...profile, ...invalid } }))
  }
})
for (const kind of ['pm2', 'systemd'] as const)
  test(
    kind + ' requires healthy process and matching release marker before confirming the switch',
    async (t) => {
      const home = await mkdtemp(join(tmpdir(), 'vibeone-unit-'))
      t.after(() => rm(home, { recursive: true, force: true }))
      const source = join(home, 'src'),
        releases = join(home, 'releases'),
        link = join(home, 'current')
      await mkdir(source)
      async function create(text: string) {
        await writeFile(join(source, 'app.cjs'), text)
        const layout = join(home, text)
        const digest = await packBundle(source, layout)
        await stageBundle(layout, releases, digest)
        return digest
      }
      const prior = await create('before'),
        next = await create('after')
      await symlink('releases/' + prior.slice(7), link)
      let marker = prior,
        active = true
      const url = await loopback(t, (_, res) =>
        res.writeHead(200, { 'x-vibeone-release': marker }).end(),
      )
      const changes: string[] = []
      const driver = processDriver(
        { kind, name: 'orders', home, port: Number(new URL(url).port), probe: '/ready' },
        async (program, args) => {
          if (args[0] === 'jlist')
            return JSON.stringify([
              { name: 'orders', pid: 9, pm2_env: { status: active ? 'online' : 'offline' } },
            ])
          if (args[1] === 'is-active') return active ? 'active' : 'failed'
          changes.push([program, ...args].join(' '))
          return ''
        },
      )
      const before = await driver.read()
      assert.equal(before.healthy, true)
      const signal = new AbortController().signal
      const candidate = await driver.candidate(next)
      await driver.apply(before, candidate, signal)
      assert.equal(await readlink(link), 'releases/' + next.slice(7))
      assert.equal((await driver.read()).healthy, false)
      marker = next
      active = false
      assert.equal((await driver.read()).healthy, false)
      active = true
      const after = await driver.read()
      assert.equal(after.healthy, true)
      assert.notEqual(after.identity, before.identity)
      await assert.rejects(driver.apply(before, candidate, signal), Unchanged)
      assert.deepEqual(changes, [
        kind === 'pm2' ? 'pm2 reload orders' : 'systemctl --user restart orders.service',
      ])
      await driver.apply(after, { digest: prior }, signal)
      marker = prior
      assert.equal((await driver.read()).healthy, true)
      await unlink(link)
      await symlink('/tmp/other', link)
      await assert.rejects(driver.read(), /Unmanaged/)
    },
  )
