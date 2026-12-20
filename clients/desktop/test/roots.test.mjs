import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, existsSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Roots } from '../tools/roots.mjs'

test('canonical roots, explicit per-session selection and revocation across reload', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'vo-roots-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const [a, b, c, alias] = ['a', 'b with spaces', 'a/nested', 'alias'].map((p) => join(dir, p))
  for (const p of [a, b, c]) mkdirSync(p)
  symlinkSync(a, alias)
  const open = (session, project = 'VO', user = 'me', origin = 'https://host') =>
    new Roots(dir, origin, { project, user, session })
  const r = open('one')
  const { roots, current } = r.add([a, b, alias])
  assert.deepEqual(
    roots.map((x) => x.name),
    ['a', 'b with spaces'],
  )
  assert.equal(current, roots[0].id)
  assert.ok(!JSON.stringify(roots).includes(dir))
  assert.throws(() => r.add([c]))
  assert.throws(() => r.add(['/']))
  assert.throws(() => r.authorize(current, 'files'))
  r.enable('files', true)
  assert.equal(open('one').authorize(current, 'files').name, 'a')
  const two = open('two')
  assert.equal(two.view().current, '')
  assert.throws(() => two.authorize(current, 'files'))
  two.change('select', roots[1].id)
  assert.equal(r.view().current, current)
  for (const other of [
    open('one', 'other'),
    open('one', 'VO', 'you'),
    open('one', 'VO', 'me', 'http://localhost'),
  ])
    assert.equal(other.view().roots.length, 0)
  r.change('remove', roots[1].id)
  assert.equal(two.view().current, '')
  assert.ok(existsSync(b))
  r.enable('files', false)
  assert.throws(() => r.authorize(current, 'files'))
})
