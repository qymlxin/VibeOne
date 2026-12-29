// Public filenames. Intermediate components and per-file digests stay in the build.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readFile, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { desktopVersion } from './desktop-version.mjs'

export const packages = Object.freeze({
  macos: 'VibeOne-macOS-arm64.dmg',
  linux: 'VibeOne-Linux-x64.tar.gz',
  delivery: 'VibeOne-delivery-kit.zip',
})

export async function version() {
  const read = async (name) =>
    JSON.parse(await readFile(new URL('../clients/desktop/' + name, import.meta.url), 'utf8'))
  return desktopVersion(await read('package.json'), await read('package-lock.json'))
}

async function regular(file) {
  const stat = await lstat(file)
  if (!stat.isFile() || !stat.size || stat.nlink !== 1)
    throw Error('Expected a nonempty regular file: ' + basename(file))
  return stat
}

export async function checksum(file) {
  await regular(file)
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex') + '  ' + basename(file) + '\n'
}

export async function writeChecksum(file) {
  await writeFile(file + '.sha256', await checksum(file), { flag: 'wx' })
}

export async function verifyChecksum(file) {
  const sidecar = file + '.sha256'
  const expected = await checksum(file)
  if (
    (await regular(sidecar)).size !== expected.length ||
    (await readFile(sidecar, 'utf8')) !== expected
  )
    throw Error('Checksum or filename mismatch: ' + basename(file))
  return expected
}
