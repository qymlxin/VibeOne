import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tree } from './integrity.mjs'
import { scratch } from './scratch.mjs'

test('the empty repo stays private and stable for one project and never replaces user files', async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'vo-work-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const template = join(root, 'empty-repository')
  await mkdir(template)
  await writeFile(join(template, 'HEAD'), 'ref: refs/heads/main\n')
  const inventory = { scratch: await tree(template) }
  const open = (project) => scratch(root, root, project, inventory)
  const first = await open('VO'),
    identity = await stat(first)
  assert.equal(identity.mode & 0o777, 0o700)
  assert.equal((await stat(await open('VO'))).ino, identity.ino)
  const other = await open('P' + 'a'.repeat(32))
  assert.notEqual(first, other)
  const path = join(first, 'keep')
  await writeFile(path, 'do not overwrite')
  await assert.rejects(open('VO'))
  assert.equal(await readFile(path, 'utf8'), 'do not overwrite')
  await assert.rejects(open('../escape'))
  await symlink(template, join(root, 'quick-projects', 'P' + 'b'.repeat(32)))
  await assert.rejects(open('P' + 'b'.repeat(32)))
  await writeFile(join(template, 'HEAD'), 'invalid')
  await assert.rejects(open('P' + 'c'.repeat(32)))
  assert.equal(await open('P' + 'a'.repeat(32)), other)
})
