import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkKit, populateKit } from './chat-catalog-kit.mjs'
import { stage } from '../apps/web/chat/stage.mjs'

test('personal catalog has exact grants and bundles and fails on a modified copy', async (t) => {
  const web = await mkdtemp(join(tmpdir(), 'vo-catalog-'))
  t.after(() => rm(web, { recursive: true, force: true }))
  const root = join(web, 'assets'),
    dir = join(root, 'apps')
  await mkdir(root)
  await stage([], null, web)
  assert.deepEqual(await checkKit(web), { project: null, apps: [] })
  const other = join(dir, 'unlisted.mjs')
  await writeFile(other, 'unexpected')
  await assert.rejects(populateKit(web), /Unexpected files/)
  await rm(other)
  const index = await populateKit(web)
  assert.equal(index.apps.length, 8)
  assert.equal(index.project, null)
  await assert.rejects(populateKit(web), /Unexpected packaged/)
  const path = join(dir, 'catalog.json')
  const original = await readFile(path)
  for (const change of [
    (s) => (s.project = 'VO'),
    (s) => s.apps.reverse(),
    (s) => (s.apps[0].manifest.permissions = ['selection.read']),
  ]) {
    const copy = structuredClone(index)
    change(copy)
    await writeFile(path, JSON.stringify(copy))
    await assert.rejects(checkKit(web, 'personal'), /Unexpected packaged/)
  }
  await writeFile(path, original)
  const app = join(dir, index.apps[0].digest + '.mjs')
  const data = await readFile(app)
  await writeFile(app, 'tampered')
  await assert.rejects(checkKit(web, 'personal'), /digest mismatch/)
  await rm(app)
  await assert.rejects(checkKit(web, 'personal'), /Missing/)
  await symlink(path, app)
  await assert.rejects(checkKit(web, 'personal'), /ordinary/)
  await rm(app)
  await writeFile(app, data)
  assert.deepEqual(await checkKit(web, 'personal'), index)
})
