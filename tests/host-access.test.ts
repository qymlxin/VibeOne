import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import {
  chmodSync,
  linkSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { initialize } from '../apps/server/instance.ts'
import { acquireLease } from '../packages/contracts/lease.ts'
import { applyHostAccess, planHostAccess } from '../scripts/host-permissions.ts'
import { replaceConfig } from '../scripts/instance-files.ts'

const unix = { skip: process.platform === 'win32' }
const mode = (name: string) => lstatSync(name).mode & 0o7777
function setup(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'vo-access-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const paths = initialize({
    directory: join(root, 'shop'),
    project: 'SHOP',
    name: 'Shop',
    owner: 'Owner',
  })
  chmodSync(paths.dir, 0o750)
  chmodSync(paths.secrets, 0o750)
  const { uid, gid } = lstatSync(paths.dir)
  const host = { directory: paths.dir, uid, gid, admin: uid }
  const owner = join(paths.secrets, 'VIBEONE_OWNER_KEY')
  const lock = join(paths.data, 'service.lock.sqlite')
  return { ...paths, host, owner, lock }
}
test(
  'private host access is planned without creating the lease or reporting credential details',
  unix,
  async (t) => {
    const { host, config, owner, lock } = setup(t)
    chmodSync(owner, 0o400)
    const next = planHostAccess(host)
    assert.equal(next.activeCredentials, 1)
    assert.equal(next.grantFiles, 2)
    assert.equal(next.prepareLease, true)
    assert.equal(lstatSync(lock, { throwIfNoEntry: false }), undefined)
    assert.ok(!JSON.stringify(next).includes('OWNER_KEY'))
    assert.ok(!JSON.stringify(next).includes(readFileSync(owner, 'utf8').trim()))
    assert.deepEqual(await applyHostAccess(host, next.approval), {
      applied: true,
      granted: 2,
      revoked: 0,
    })
    assert.equal(mode(owner), 0o440)
    assert.equal(mode(config), 0o640)
    assert.equal(mode(lock), 0o600)
    assert.equal(planHostAccess(host).grantFiles, 0)
  },
)
test(
  'a replaced configuration revokes retired reads and prevents stale confirmations',
  unix,
  async (t) => {
    const { host, config, secrets, owner } = setup(t)
    await applyHostAccess(host, planHostAccess(host).approval)
    const stale = planHostAccess(host)
    const prior = readFileSync(config, 'utf8')
    const next = join(secrets, 'NEXT_OWNER')
    writeFileSync(next, 'k'.repeat(34), { mode: 0o600 })
    const content = prior.replace('VIBEONE_OWNER_KEY', 'NEXT_OWNER')
    replaceConfig(config, prior, content)
    await assert.rejects(applyHostAccess(host, stale.approval), /plan changed/)
    const planned = planHostAccess(host)
    assert.equal(planned.grantFiles, 2)
    assert.equal(planned.revokeFiles, 1)
    await applyHostAccess(host, planned.approval)
    assert.equal(mode(next), 0o640)
    assert.equal(mode(owner), 0o600)
    assert.equal(readFileSync(config, 'utf8'), content)
    replaceConfig(config, content, prior)
    await applyHostAccess(host, planHostAccess(host).approval)
    assert.equal(mode(next), 0o600)
    assert.equal(mode(owner), 0o640)
  },
)
test('the service lease blocks administrator access changes', unix, async (t) => {
  const { host, lock, config, owner } = setup(t)
  const lease = acquireLease(lock)
  try {
    await assert.rejects(applyHostAccess(host, planHostAccess(host).approval), /Stop the service/)
    assert.equal(mode(config), 0o600)
    assert.equal(mode(owner), 0o600)
  } finally {
    lease.close()
  }
})
test(
  'host plans reject missing credentials, links, nonempty leases and unsafe modes',
  unix,
  (t) => {
    for (const mutate of [
      (p: ReturnType<typeof setup>) => rmSync(p.owner),
      (p: ReturnType<typeof setup>) => linkSync(p.owner, p.lock),
      (p: ReturnType<typeof setup>) => symlinkSync(p.owner, p.lock),
      (p: ReturnType<typeof setup>) => symlinkSync(p.owner, join(p.secrets, 'OLD_KEY')),
      (p: ReturnType<typeof setup>) => writeFileSync(p.lock, 'unexpected', { mode: 0o600 }),
      (p: ReturnType<typeof setup>) => chmodSync(p.owner, 0o644),
      (p: ReturnType<typeof setup>) => chmodSync(p.secrets, 0o770),
      (p: ReturnType<typeof setup>) => chmodSync(p.data, 0o750),
      (p: ReturnType<typeof setup>) => chmodSync(p.config, 0o660),
      (p: ReturnType<typeof setup>) => {
        p.host.admin++
      },
    ]) {
      const paths = setup(t)
      mutate(paths)
      assert.throws(() => planHostAccess(paths.host))
    }
  },
)
