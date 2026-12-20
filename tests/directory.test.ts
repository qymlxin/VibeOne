import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Store } from '../apps/server/store.ts'
import { Directory } from '../apps/server/directory.ts'
import { digest, loadConfig } from '../apps/server/config.ts'
import { snapshot, restore } from '../apps/server/recovery.ts'
import { fixture, settings, testKey } from './fixtures.ts'

const invite = () => ({
  action: 'invite',
  name: '顾星辰',
  request: randomUUID(),
  roles: ['developer'],
})
test('single-use invites expire at the boundary, reject duplication and store digests only', (t) => {
  let now = Date.parse('2026-12-19T12:00:00Z')
  const { store, config, project, member } = fixture(t, {}, () => new Date(now).toISOString())
  const directory = new Directory(config, store)
  const admin = { store, project, member: member('admin') },
    payload = invite()
  const first = directory.change(admin, payload)
  assert.throws(() => directory.change(admin, payload), /此邀请已创建/)
  assert.equal(directory.list(admin).items.at(-1)?.state, 'pending')
  now += 86400000
  assert.equal(directory.list(admin).items.at(-1)?.state, 'expired')
  assert.throws(() => directory.redeem({ code: first.code }), /过期/)
  const next = directory.change(admin, {
    action: 'reset',
    id: first.id,
    version: 1,
    roles: ['viewer'],
  })
  const { token } = directory.redeem({ code: next.code })
  assert.throws(() => directory.redeem({ code: next.code }), /过期/)
  assert.equal(directory.owner(digest(token)), first.id)
  assert.deepEqual(project.members.at(-1), { id: first.id, name: payload.name, roles: ['viewer'] })
  const log = JSON.stringify([
    store.db.prepare('SELECT * FROM project_members').all(),
    store.history(project.id),
    directory.list(admin),
    config,
  ])
  for (const secret of [next.code!, first.code!, token]) assert.ok(!log.includes(secret))
  assert.ok(log.includes(digest(token)))
  assert.throws(
    () => directory.change(admin, { action: 'disable', id: first.id, version: 2 }),
    /已更新/,
  )
  directory.change(admin, { action: 'disable', id: first.id, version: 3 })
  assert.equal(directory.owner(digest(token)), undefined)
  assert.equal(
    project.members.some((m) => m.id === first.id),
    false,
  )
})
test('project, admin and instance policies cannot be bypassed through managed membership', (t) => {
  const { store, config, project, member } = fixture(t)
  const two = { ...project, id: 'TWO' }
  config.projects.push(two)
  const admin = { store, project, member: member('admin') }
  const directory = new Directory(config, store)
  for (const roles of [['admin'], ['admin', 'product'], ['viewer', 'viewer'], []]) {
    assert.throws(() => directory.change(admin, { ...invite(), roles }))
  }
  const viewer = { ...admin, member: member('viewer') }
  assert.throws(() => directory.list(viewer))
  assert.throws(() => directory.change(viewer, invite()))
  const row = directory.change(admin, invite())
  assert.throws(() =>
    directory.change(
      { ...admin, project: two },
      { id: row.id, action: 'reset', version: 1, roles: ['viewer'] },
    ),
  )
  assert.throws(() => directory.change(admin, { action: 'disable', id: 'admin', version: 1 }))
  assert.equal(
    directory.list({ ...admin, project: two }).items.some((m) => m.id === row.id),
    false,
  )
  project.localInvitations = false
  assert.throws(() => directory.redeem({ code: row.code }))
  assert.throws(() => directory.change(admin, invite()))
  assert.equal(new Directory(config, store, true).supportsInvites, false)
})
test('a restart keeps active members, while restoring a snapshot invalidates members and pending invites', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vo-invite-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const config = loadConfig(settings(), testKey)
  const project = config.projects[0]!
  const source = join(root, 'data')
  const file = join(source, 'delivery.sqlite')
  const store = new Store(file)
  const admin = { project, member: project.members[0]!, store }
  const directory = new Directory(config, store)
  const active = directory.change(admin, invite())
  const { token } = directory.redeem({ code: active.code })
  const pending = directory.change(admin, invite())
  await snapshot(source, join(root, 'safe'))
  store.close()
  const reopen = new Store(file)
  const after = new Directory(config, reopen)
  assert.equal(after.owner(digest(token)), active.id)
  assert.equal(project.members.filter((m) => m.id === active.id).length, 1)
  reopen.close()
  const report = await restore(join(root, 'safe'), join(root, 'restored'))
  assert.equal(report.held.credentials, 2)
  const restored = new Store(join(root, 'restored', 'delivery.sqlite'))
  t.after(() => restored.close())
  const held = new Directory(config, restored)
  assert.equal(held.owner(digest(token)), undefined)
  assert.throws(() => held.redeem({ code: pending.code }))
  assert.equal(
    held.list({ ...admin, store: restored }).items.filter((m) => m.state === 'disabled').length,
    2,
  )
  assert.equal(
    project.members.some((m) => m.id === active.id),
    false,
  )
})
