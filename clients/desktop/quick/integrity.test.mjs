import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtemp,
  mkdir,
  writeFile,
  link,
  symlink,
  realpath,
  chmod,
  rm,
  unlink,
} from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { tree, lockedFiles } from './integrity.mjs'

async function dir(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'vo-sdk-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

test('a component cannot gain files, links or changed executable bits', async (t) => {
  const root = await dir(t),
    pkg = join(root, 'sdk'),
    file = join(pkg, 'cli')
  await mkdir(pkg)
  await writeFile(file, Buffer.alloc(512 * 1024, 7), { mode: 0o755 })
  const expected = await tree(pkg)
  assert.deepEqual(await tree(pkg, expected), expected)
  const extra = join(pkg, 'extra')
  await writeFile(extra, 'unexpected')
  await assert.rejects(tree(pkg, expected))
  await unlink(extra)
  await chmod(file, 0o644)
  await assert.rejects(tree(pkg, expected))
  await chmod(file, 0o755)
  await writeFile(file, Buffer.alloc(512 * 1024, 8))
  await assert.rejects(tree(pkg, expected))
  await writeFile(file, Buffer.alloc(512 * 1024, 7))
  await link(file, join(root, 'other'))
  await assert.rejects(tree(pkg, expected))
  await unlink(file)
  await symlink(join(root, 'other'), file)
  await assert.rejects(tree(pkg, expected))
  await unlink(file)
  await assert.rejects(tree(pkg, expected))
})
test('nested package files must be reviewed separately', async (t) => {
  const base = await dir(t),
    direct = 'node_modules/kit',
    nested = direct + '/node_modules/nested'
  await mkdir(join(base, nested), { recursive: true })
  for (const name of [direct, nested]) await writeFile(join(base, name, 'entry.js'), 'export {}')
  const lock = { packages: { '': {}, [direct]: {}, 'node_modules/foreign': { os: ['other'] } } }
  const one = await lockedFiles(base, lock)
  assert.deepEqual(Object.keys(one), [direct + '/entry.js'])
  await assert.rejects(tree(base, one))
  lock.packages[nested] = {}
  const both = await lockedFiles(base, lock)
  await tree(base, both)
  await assert.rejects(tree(base, both, AbortSignal.abort()))
})
