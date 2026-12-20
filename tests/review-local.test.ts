import test from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkReview, digest, readBounded } from '../scripts/review-local.ts'
import { reviewFiles } from './review-fixture.ts'

test('offline handoff ignores working edits, local replace refs and private Git configuration', (t) => {
  const { inputs, git, commit, data, changes } = reviewFiles(t)
  const { repo, source } = inputs
  const beforeFiles = () => [
    git('show-ref'),
    git('count-objects'),
    readFileSync(join(repo, '.git', 'index')),
    readFileSync(join(repo, 'old.txt')),
    readFileSync(changes),
  ]
  writeFileSync(join(repo, 'old.txt'), 'work in progress\n')
  git('add', 'old.txt')
  git('replace', commit, data.checkpoint.base)
  const before = beforeFiles()
  const checked = checkReview(inputs)
  assert.equal(checked.commit, commit)
  assert.equal(checked.source, source)
  assert.deepEqual(beforeFiles(), before)
  assert.throws(() => checkReview({ ...inputs, source: 'main' }), /must differ/)
  for (const invalid of [
    '../a',
    '--option',
    'refs/../outside',
    'topic @{0}',
    'work\nteam',
    'no-such-ref',
  ]) {
    assert.throws(() => checkReview({ ...inputs, source: invalid }))
  }
  git('replace', '-d', commit)
  git('commit', '-q', '-m', 'extra')
  assert.throws(() => checkReview(inputs), /one commit/)
})
test('handoff requires an exact independently supplied ticket and patch even when a manifest hash changes too', (t) => {
  const { inputs, data, record, changes, manifest, patch } = reviewFiles(t, 'gitlab')
  const { ticket } = inputs
  const verify = () => checkReview(inputs)
  assert.deepEqual(verify().ticket.target, data.target)
  for (const value of [
    { ...data, target: { ...data.target, token: 'sensitive' } },
    { ...data, target: { ...data.target, projectUrl: 'http://git.example/team/repo' } },
    { ...data, requirement: 'SHOP-2' },
    { ...data, checkpoint: { ...data.checkpoint, files: 3 } },
    { ...data, checkpoint: { ...data.checkpoint, files: 0 } },
  ]) {
    writeFileSync(ticket, JSON.stringify(value))
    assert.throws(verify)
  }
  writeFileSync(ticket, JSON.stringify(data))
  const changed = patch.replace('+reviewed', '+modified')
  writeFileSync(changes, changed)
  assert.throws(verify, /digest/)
  writeFileSync(record, JSON.stringify({ ...manifest, sha256: digest(changed) }))
  assert.throws(verify, /did not reproduce/)
  writeFileSync(record, JSON.stringify({ ...manifest, project: 'OTHER' }))
  assert.throws(verify, /does not match/)
  writeFileSync(record, JSON.stringify(manifest))
  unlinkSync(changes)
  symlinkSync(ticket, changes)
  assert.throws(verify)
})
test('review credentials must be private bounded files without links', (t) => {
  const { dir } = reviewFiles(t)
  const file = join(dir, 'token')
  writeFileSync(file, 'synthetic-key')
  chmodSync(file, 0o644)
  assert.throws(() => readBounded(file, 100, true), /owner-only/)
  chmodSync(file, 0o600)
  assert.equal(readBounded(file, 100, true).toString(), 'synthetic-key')
  assert.throws(() => readBounded(file, 2, true), /bounded/)
})
