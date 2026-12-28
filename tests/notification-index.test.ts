import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync } from 'node:fs'
import { NotificationIndex } from '../apps/server/notification-index.ts'
import { Store } from '../apps/server/store.ts'
import { scenario } from './fixtures.ts'

function topics(store: Store, project = 'ONE') {
  const list = store.db
    .prepare('SELECT * FROM notification_topics WHERE project=? ORDER BY id')
    .all(project)
  return list.map((r) => ({
    id: Number(r.id),
    recipient: String(r.recipient),
    kind: String(r.kind),
    detail: JSON.parse(String(r.source)),
  }))
}
test('opening a pre-finding index projects active reviews without resetting other receipts', (t) => {
  const { store, advance, change } = scenario(t)
  advance('review')
  change({ type: 'review.open', anchor: 'risks', note: 'Check capacity' }, 'reviewer')
  const owner = topics(store).find(
    (row) => row.kind === 'assignment' && row.recipient === 'product',
  )!
  store.db.prepare("INSERT INTO notification_reads VALUES(?,'ONE','product',0)").run(owner.id)
  store.db.exec(
    "DELETE FROM notification_topics WHERE kind='finding';ALTER TABLE notification_versions DROP COLUMN generation",
  )
  store.atomic(() => new NotificationIndex(store.db))
  const after = topics(store)
  assert.deepEqual(
    after
      .filter((row) => row.kind === 'finding')
      .map((row) => row.recipient)
      .sort(),
    ['developer', 'product'],
  )
  assert.equal(
    store.db.prepare("SELECT topic FROM notification_reads WHERE member='product'").get()?.topic,
    owner.id,
  )
  store.atomic(() => new NotificationIndex(store.db))
  assert.deepEqual(topics(store), after)
})
test('new responsibilities get new IDs while narrowing a set preserves its receipt', (t) => {
  const { store, advance, change } = scenario(t)
  assert.deepEqual(
    topics(store).map((t) => [t.kind, t.recipient]),
    [['assignment', 'product']],
  )
  advance('development')
  const active = () => topics(store).find((t) => t.recipient === 'developer')!
  const assigned = active()
  assert.equal(assigned.detail.tasks, 2)
  store.db.prepare("INSERT INTO notification_reads VALUES(?,'ONE','developer',0)").run(assigned.id)
  const done = (taskId: string) =>
    change({ type: 'task.move', taskId, status: 'done', evidence: 'Delivered' }, 'developer')
  done('T-1')
  assert.equal(active().id, assigned.id)
  assert.equal(active().detail.tasks, 1)
  const readCount = () => store.db.prepare('SELECT COUNT(*) n FROM notification_reads').get()?.n
  assert.equal(readCount(), 1)
  change({ type: 'task.move', taskId: 'T-1', status: 'todo' }, 'developer')
  assert.ok(active().id > assigned.id)
  assert.equal(readCount(), 0)
  done('T-1')
  change({ type: 'task.reassign', taskId: 'T-2', owner: 'admin', reason: 'On call' }, 'product')
  assert.equal(active(), undefined)
  assert.equal(topics(store).find((r) => r.recipient === 'admin')?.detail.tasks, 1)
})
test('watch events use the scoped audit sequence and clean up on unfollow', (t) => {
  const { store, id, member } = scenario(t)
  const follow = store.db.prepare("INSERT INTO favorites VALUES(?,'viewer',?)")
  follow.run('ONE', id)
  follow.run('TWO', id)
  const changed = (as: 'viewer' | 'product') =>
    store.event('ONE', member(as), {
      type: 'comment.add',
      subject: 'c',
      note: 'private',
      requirement: id,
    })
  const entry = () => topics(store).find((t) => t.recipient === 'viewer')
  assert.equal(entry(), undefined)
  store.atomic(() => changed('viewer'))
  assert.equal(entry(), undefined)
  const first = store.atomic(() => changed('product'))
  assert.equal(entry()!.detail.sequence, first.seq)
  assert.ok(!JSON.stringify(entry()).includes('private'))
  store.atomic(() => changed('viewer'))
  assert.equal(entry()!.detail.sequence, first.seq)
  const last = store.atomic(() => changed('product'))
  assert.equal(entry()!.detail.sequence, last.seq)
  assert.equal(topics(store).length, 2)
  assert.equal(topics(store, 'TWO').length, 0)
  assert.throws(() =>
    store.atomic(() => {
      changed('product')
      throw Error('abort')
    }),
  )
  assert.equal(entry()!.detail.sequence, last.seq)
  store.db.prepare("DELETE FROM favorites WHERE project='ONE'").run()
  assert.equal(entry(), undefined)
})
test('bootstrap reads older requirements, keeps the schema marker and catches up stale versions', (t) => {
  const { read } = scenario(t)
  const root = mkdtempSync(join(tmpdir(), 'vo-planning-notifications-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, 'workspace.sqlite')
  const older = new Store(file)
  const version = (store: Store) => store.db.prepare('PRAGMA user_version').get()?.user_version
  const initial = version(older)
  older.db.exec(
    'DROP TRIGGER notification_follow; DROP TRIGGER notification_unfollow; DROP TABLE notification_reads; DROP TABLE notification_topics; DROP TABLE notification_versions; DROP INDEX favorite_watchers',
  )
  const add = older.db.prepare(
    "INSERT INTO records(project,kind,id,version,updated,body) VALUES('ONE','requirement',?,1,?,?)",
  )
  for (let i = 1; i <= 15; i++) {
    const item = { ...read(), id: 'ONE-' + i }
    add.run(item.id, item.updatedAt, JSON.stringify(item))
  }
  older.close()
  const projected = new Store(file)
  assert.equal(version(projected), initial)
  assert.equal(topics(projected).length, 15)
  const ids = topics(projected).map((t) => t.id)
  projected.db
    .exec(`UPDATE records SET version=2,body=json_set(body,'$.owner','admin','$.version',2)
 WHERE id='ONE-5'`)
  projected.close()
  const refreshed = new Store(file)
  t.after(() => refreshed.close())
  assert.equal(topics(refreshed).length, 15)
  assert.equal(topics(refreshed).filter((r) => ids.includes(r.id)).length, 14)
  assert.equal(topics(refreshed).at(-1)?.recipient, 'admin')
  assert.equal(version(refreshed), initial)
})
