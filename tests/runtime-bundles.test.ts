import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import {
  chmod,
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  hash,
  packBundle,
  stageBundle,
  verifiedAsset,
  verifyBundle,
} from '../apps/deployer/runtime/bundles.ts'
async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'vibeone-release-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const source = join(root, 'src'),
    layout = join(root, 'oci'),
    releases = join(root, 'releases')
  await mkdir(join(source, 'bin'), { recursive: true })
  await writeFile(join(source, 'bin', 'api'), 'data', { mode: 0o755 })
  await writeFile(join(source, 'readme.txt'), 'data')
  await writeFile(join(source, 'config.json'), '{}')
  return { root, source, layout, releases }
}
test('deterministic OCI releases preserve executable bits and never trust tags or mutated files', async (t) => {
  const { root, source, layout, releases } = await fixture(t)
  const digest = await packBundle(source, layout)
  assert.equal(await packBundle(source, join(root, 'second')), digest)
  await assert.rejects(packBundle(source, layout))
  assert.equal(
    JSON.parse(await readFile(join(layout, 'index.json'), 'utf8')).manifests[0].digest,
    digest,
  )
  const dir = await stageBundle(layout, releases, digest)
  assert.equal(dir, await stageBundle(layout, releases, digest))
  assert.equal((await stat(join(dir, 'bin', 'api'))).mode & 0o111, 0o110)
  assert.equal((await stat(join(dir, 'readme.txt'))).mode & 0o111, 0)
  await chmod(join(dir, 'readme.txt'), 0o600)
  await writeFile(join(dir, 'readme.txt'), 'evil')
  await assert.rejects(verifyBundle(releases, digest), /changed/)
  await assert.rejects(stageBundle(layout, releases, digest), /changed/)
  await assert.rejects(verifyBundle(releases, '../../bogus'))
})
test('damaged blobs, missing layers and traversal never expose a partial release', async (t) => {
  const { source, layout, releases } = await fixture(t)
  const digest = await packBundle(source, layout)
  const blob = (d: string) => join(layout, 'blobs', 'sha256', d.slice(7))
  await writeFile(blob(hash('data')), 'evil')
  await assert.rejects(stageBundle(layout, releases, digest), /match/)
  assert.deepEqual(await readdir(releases), [])
  const file = JSON.parse(await readFile(blob(digest), 'utf8'))
  file.layers[0].annotations['org.opencontainers.image.title'] = '../export'
  const bad = JSON.stringify(file)
  await writeFile(blob(hash(bad)), bad)
  await assert.rejects(stageBundle(layout, releases, hash(bad)))
  await writeFile(blob(digest), bad)
  await assert.rejects(stageBundle(layout, releases, digest), /mismatch/)
  assert.deepEqual(await readdir(releases), [])
})
test('rejects links, private inputs and layouts under the release root', async (t) => {
  const { source, layout } = await fixture(t)
  await assert.rejects(packBundle(source, join(source, 'out')))
  const path = join(source, 'private')
  await symlink(join(source, 'bin', 'api'), path)
  await assert.rejects(packBundle(source, layout))
  await unlink(path)
  await link(join(source, 'bin', 'api'), path)
  await assert.rejects(packBundle(source, layout))
  await unlink(path)
  await writeFile(join(source, '.env.production'), 'example')
  await assert.rejects(packBundle(source, layout))
})

test('verified route assets are selected from the pinned inventory and respect read cancellation', async (t) => {
  const { source, layout, releases } = await fixture(t)
  const digest = await packBundle(source, layout)
  const root = await stageBundle(layout, releases, digest)
  assert.deepEqual(await verifiedAsset(releases, digest, 'bin/api'), {
    path: join(root, 'bin/api'),
    checksum: hash('data'),
  })
  for (const path of ['missing', '../api', './bin/api'])
    await assert.rejects(verifiedAsset(releases, digest, path), /Missing release asset/)
  const signal = AbortSignal.abort()
  await assert.rejects(verifiedAsset(releases, digest, 'bin/api', signal), { name: 'AbortError' })
  await assert.rejects(verifyBundle(releases, digest, signal), { name: 'AbortError' })
})
