import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../apps/server/store.ts'
import { Problem } from '../apps/server/errors.ts'

const actor = { id: 'a', name: 'A' }
const comment = { actor, text: 'clarify', requirement: 'ONE-1' }

test('the ledger, version and numbering roll back with a failed delivery', (t) => {
  const s = new Store(':memory:')
  t.after(() => s.close())
  s.onEvent = () => {
    throw new Error('outbox failure')
  }
  assert.throws(
    () =>
      s.atomic(() => {
        assert.equal(s.nextId('ONE'), 'ONE-1')
        s.insert('ONE', 'comment', comment)
        s.event('ONE', actor, { type: 'comment.created', subject: 'ONE-1', note: 'created' })
      }),
    /outbox/,
  )
  assert.equal(s.count('ONE', 'comment'), 0)
  assert.equal(s.history('ONE').length, 0)
  assert.equal(
    s.atomic(() => s.nextId('ONE')),
    'ONE-1',
  )
  assert.throws(() => s.insert('ONE', 'comment', comment), /Transaction required/)
  assert.throws(() => s.atomic(async () => 1), /external effects/)
})

test('records, history and counters survive restart and reject stale or foreign writes', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'vibeone-test-'))
  const file = join(directory, 'workspace.sqlite')
  let s = new Store(file)
  t.after(() => {
    s.close()
    rmSync(directory, { recursive: true, force: true })
  })
  const original = s.atomic(() => {
    const id = s.nextId('ONE')
    const item = s.insert('ONE', 'comment', comment)
    s.event('ONE', actor, {
      type: 'comment.created',
      subject: item.id,
      requirement: id,
      note: 'note with 100% coverage',
    })
    return item
  })
  s.close()
  s = new Store(file)
  assert.equal(
    s.atomic(() => s.nextId('ONE')),
    'ONE-2',
  )
  assert.equal(s.history('ONE', { query: '100%', requirement: 'ONE-1' }).length, 1)
  assert.deepEqual(s.history('TWO'), [])
  assert.deepEqual(s.list('ONE', 'comment', { requirement: 'ONE-1' }), [original])
  assert.throws(
    () => s.get('TWO', 'comment', original.id),
    (e) => e instanceof Problem && e.statusCode === 404,
  )
  const second = s.atomic(() => s.save('ONE', 'comment', { ...original, text: 'new' }))
  assert.equal(second.version, 2)
  assert.throws(
    () => s.atomic(() => s.save('ONE', 'comment', original)),
    (e) => e instanceof Problem && e.statusCode === 409,
  )
  assert.throws(() => s.atomic(() => s.save('TWO', 'comment', second)), Problem)
  assert.equal(s.get('ONE', 'comment', original.id).text, 'new')
})
