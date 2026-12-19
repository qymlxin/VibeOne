import assert from 'node:assert/strict'
import test from 'node:test'
import { scenario } from './fixtures.ts'
import { releaseCommand } from '../apps/server/releases.ts'
import { page, pageQuery } from '../apps/server/views.ts'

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

test('review counts exclude the correct release or rollback applicant before pagination', (t) => {
  const { ctx, project, store, id, read, advance } = scenario(t)
  advance('release')
  store.atomic(() =>
    releaseCommand(ctx('admin'), {
      type: 'release.plan',
      id,
      version: read().version,
      environment: 'stage',
      artifact: 'v2',
      fallback: 'v1',
      strategy: 'cascade',
    }),
  )
  const release = read().releases[0]!
  const other = ctx('reviewer').member
  const list = (role: 'reviewer' | 'admin' | 'viewer') =>
    page(ctx(role), pageQuery.parse({ kind: 'requirement', scope: 'reviews', q: id, limit: 1 }))
      .total
  for (const production of [true, false])
    for (const separate of [true, false])
      for (const state of ['requested', 'rollbackRequested'] as const) {
        project.separateReviews = separate
        store.atomic(() =>
          store.save('ONE', 'requirement', {
            ...read(),
            releases: [{ ...release, state, production, rollbackBy: other }],
          }),
        )
        const distinct = production || separate
        assert.equal(list('admin'), distinct && state === 'requested' ? 0 : 1)
        assert.equal(list('reviewer'), distinct && state === 'rollbackRequested' ? 0 : 1)
        assert.equal(list('viewer'), 0)
      }
  store.atomic(() =>
    store.save('ONE', 'requirement', { ...read(), releases: [{ ...release, state: 'approved' }] }),
  )
  assert.equal(list('reviewer'), 0)
})
