import assert from 'node:assert/strict'
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { collect } from './release-assets.mjs'
import { checksum, packages, version, writeChecksum } from './release-files.mjs'

const revision = 'b'.repeat(40)

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'vo release-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const input = join(root, 'input')
  const output = join(root, 'release')
  const release = await version()
  const paths = {}
  for (const [kind, name] of Object.entries(packages)) {
    // A failed job may be retried independently on the same revision.
    const dir = join(
      input,
      'internal-' + kind + '-v' + release + '-' + revision + (kind === 'macos' ? '-2' : '-1'),
    )
    await mkdir(dir, { recursive: true })
    const path = join(dir, name)
    await writeFile(path, 'verified ' + name)
    await writeChecksum(path)
    paths[kind] = dir
  }
  return { paths, root, input, output, release }
}

test('only three user-facing downloads and one checksum list leave CI', async (t) => {
  const { input, output } = await fixture(t)
  await collect(input, output, revision)
  const downloads = [
    'VibeOne-macOS-arm64.dmg',
    'VibeOne-Linux-x64.tar.gz',
    'VibeOne-delivery-kit.zip',
  ]
  assert.deepEqual((await readdir(output)).sort(), ['SHA256SUMS', ...downloads].sort())
  const manifest = await readFile(join(output, 'SHA256SUMS'), 'utf8')
  const sums = await Promise.all(downloads.map((name) => checksum(join(output, name))))
  assert.equal(manifest, sums.join(''))
  await assert.rejects(collect(input, output, revision), /new output/)
  assert.equal(await readFile(join(output, 'SHA256SUMS'), 'utf8'), manifest)
})

test('mismatched commits, stale versions, duplicate or absent platforms cannot publish', async (t) => {
  const { input, output, release, paths } = await fixture(t)
  const mac = paths.macos
  await assert.rejects(collect(input, output, 'a'.repeat(40)), /Missing or duplicate/)
  await assert.rejects(collect(input, output, revision.slice(0, 7)), /revision/)
  const old = mac.replace('-v' + release + '-', '-v0.0.0-')
  await rename(mac, old)
  await assert.rejects(collect(input, output, revision), /Missing or duplicate/)
  await rename(old, mac)
  await mkdir(mac + '1')
  await assert.rejects(collect(input, output, revision), /Missing or duplicate/)
  await rm(mac + '1', { recursive: true })
  await rm(paths.delivery, { recursive: true })
  await assert.rejects(collect(input, output, revision), /Missing or duplicate/)
  await assert.rejects(readdir(output), /ENOENT/)
})

test('unexpected files, links and corrupted data leave no publishable directory', async (t) => {
  const { input, output, paths, root } = await fixture(t)
  const dir = paths.delivery
  const copy = join(root, 'elsewhere')
  await rename(dir, copy)
  await symlink(copy, dir)
  await assert.rejects(collect(input, output, revision), /Missing or duplicate/)
  await rm(dir)
  await rename(copy, dir)
  const file = join(dir, packages.delivery)
  const extra = join(dir, 'VibeOne-manual-mac.zip')
  await copyFile(file, extra)
  await assert.rejects(collect(input, output, revision), /Unexpected files/)
  await rm(extra)
  await writeFile(file, 'damaged')
  await assert.rejects(collect(input, output, revision), /mismatch/)
  assert.deepEqual(await readdir(root), ['input'])
})
