import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { resolveWorker } from './components.mjs'
import { tree } from './integrity.mjs'

test('both engines use the sealed worker and ignore previous private installations', async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'vo-worker-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const data = join(root, 'data')
  const resource = join(root, 'personal')
  const runner = join(resource, 'runner')
  const worker = join(runner, 'worker.cjs')
  await mkdir(data)
  await mkdir(runner, { recursive: true })
  await writeFile(worker, 'synthetic')
  const book = { base: await tree(runner) }
  const old = join(root, 'previous')
  await mkdir(old)
  await writeFile(join(old, 'worker.cjs'), 'untouched')
  await symlink(old, join(data, 'quick-claude-v1'))
  for (const claude of [false, true])
    assert.equal(await resolveWorker({ resource, data, claude }, book), worker)
  assert.equal(await readFile(join(old, 'worker.cjs'), 'utf8'), 'untouched')
  await assert.rejects(resolveWorker({ resource }, {}))
  await writeFile(worker, 'corrupted')
  await assert.rejects(resolveWorker({ resource, data, claude: true }, book))
})
