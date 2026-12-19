import test from 'node:test'
import assert from 'node:assert/strict'
import { ownerLabels } from '../apps/web/src/owner-labels.ts'

test('owner labels preserve unique names and separate project rosters with the same accounts', () => {
  const alice = { id: 'a', name: '张伟' }
  const both = [alice, { id: 'b', name: '张伟' }, { id: 'lead', name: '林青' }]
  assert.deepEqual(
    [...ownerLabels(both)],
    [
      ['a', '张伟（a）'],
      ['b', '张伟（b）'],
      ['lead', '林青'],
    ],
  )
  const refreshed = [alice]
  assert.equal(ownerLabels(refreshed).get('a'), '张伟')
  assert.equal(ownerLabels(refreshed).get('b'), undefined)
  assert.equal(ownerLabels(both).get('a'), '张伟（a）')
  assert.equal(alice.name, '张伟')
})

test('matching normalized display names preserve their original spelling and submitted ID', () => {
  const roster = [
    { id: 'tm-1', name: 'José Lee' },
    { id: 'tm-2', name: 'Jose\u0301  Lee' },
    { id: 'tm-3', name: 'José\tLee' },
    { id: 'tm-4', name: 'Jose Lee' },
  ]
  const labels = ownerLabels(roster)
  assert.equal(labels.get('tm-1'), 'José Lee（tm-1）')
  assert.equal(labels.get('tm-2'), 'Jose\u0301  Lee（tm-2）')
  assert.equal(labels.get('tm-3'), 'José\tLee（tm-3）')
  assert.equal(labels.get('tm-4'), 'Jose Lee')
})

test('literal account-style names cannot duplicate a generated label', () => {
  const roster = [
    { id: 'a', name: '张伟' },
    { id: 'b', name: '张伟' },
    { id: 'c', name: '张伟（a）' },
    { id: 'd', name: '张伟（a）（c）' },
  ]
  const labels = ownerLabels(roster)
  assert.equal(labels.get('a'), '张伟（a）')
  assert.equal(labels.get('b'), '张伟（b）')
  assert.equal(labels.get('c'), '张伟（a）（c）')
  assert.equal(labels.get('d'), '张伟（a）（c）（d）')
})
