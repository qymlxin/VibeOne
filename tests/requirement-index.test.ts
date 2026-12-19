import assert from 'node:assert/strict'
import test from 'node:test'
import { scenario } from './fixtures.ts'

test('requirement index follows edits and contributor changes in the same transaction without changing order', (t) => {
  const { store, id, read, advance } = scenario(t, {}, () => '2026-12-19T12:00:00.000Z')
  const summary = () =>
    store.db
      .prepare(
        'SELECT ordinal,status,title,version,needs_review FROM requirement_queue WHERE project=? AND id=?',
      )
      .get('ONE', id)!
  const people = () =>
    store.db
      .prepare(
        'SELECT DISTINCT person FROM requirement_people WHERE project=? AND relation=? ORDER BY person',
      )
      .all('ONE', 'open')
      .map((r) => r.person)
  const before = summary()
  store.atomic(() => store.insert('TWO', 'requirement', { ...read(), title: 'Two' }, id))
  assert.equal(summary().title, before.title)
  advance('development')
  const item = read()
  assert.ok(item.tasks.length >= 2)
  assert.equal(summary().status, 'development')
  assert.equal(summary().ordinal, before.ordinal)
  assert.equal(summary().version, item.version)
  const assign = (name: string) =>
    store.save('ONE', 'requirement', {
      ...item,
      tasks: item.tasks.map((t) => ({ ...t, owner: name })),
    })
  assert.throws(
    () =>
      store.atomic(() => {
        assign('reviewer')
        assert.deepEqual(people(), ['reviewer'])
        throw Error('rollback')
      }),
    /rollback/,
  )
  assert.ok(!people().includes('reviewer'))
  store.atomic(() => assign('product'))
  assert.deepEqual(people(), ['product'])
  store.db
    .prepare("DELETE FROM records WHERE project='ONE' AND id=? AND kind='requirement'")
    .run(id)
  assert.equal(summary(), undefined)
  assert.deepEqual(people(), [])
  assert.equal(
    store.db.prepare("SELECT title FROM requirement_queue WHERE project='TWO' AND id=?").get(id)
      ?.title,
    'Two',
  )
  assert.equal(store.db.prepare('PRAGMA foreign_key_check').get(), undefined)
})
