// Package the two independently tested clients without changing their signed bundles.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  accessSync,
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { verifyAppleSilicon } from './architecture.mjs'
import {
  packages,
  verifyChecksum,
  version,
  writeChecksum,
} from '../../../scripts/release-files.mjs'

if (process.platform !== 'darwin' || process.arch !== 'arm64')
  throw Error('Build the macOS image on Apple Silicon')
const { values } = parseArgs({ options: { input: { type: 'string' }, output: { type: 'string' } } })
const here = fileURLToPath(new URL('.', import.meta.url))
const input = resolve(values.input ?? join(here, '../dist'))
const output = resolve(values.output ?? join(here, '../../../dist/macos'))
if (existsSync(output)) throw Error('Choose a new output directory: ' + output)
const release = await version()
const sources = ['VibeOne-personal-mac.zip', 'VibeOne-manual-mac.zip']
for (const file of sources) await verifyChecksum(join(input, file))

mkdirSync(dirname(output), { recursive: true })
const work = mkdtempSync(join(dirname(output), '.macos-'))
const mount = join(work, 'volume')
const staging = join(work, 'publish')
const sparse = join(work, 'installer.sparseimage')
const image = join(staging, packages.macos)
const main = join(work, 'VibeOne.app')
const manual = join(work, 'VibeOne Personal')
const runtime = join(manual, 'runtime')
const app = join(mount, 'VibeOne.app')
const connect = join(mount, 'VibeOne Connect')
const target = join(connect, 'runtime')
const files = new Map([
  ['Connect to Server.command', join(here, '../personal/Connect.command')],
  ['Start Local Web.command', join(manual, 'Start.command')],
  ['Start Local Web and Keep Data.command', join(manual, 'Start-with-local-data.command')],
  ['README.md', join(here, 'README.md')],
  ['README.zh-CN.md', join(here, 'README.zh-CN.md')],
])
const run = (name, ...args) => execFileSync('/usr/bin/' + name, args, { encoding: 'utf8' })
const disk = (...args) => run('hdiutil', ...args, '-quiet')

function withVolume(file, readOnly, callback) {
  disk(
    'attach',
    '-nobrowse',
    '-noautoopen',
    ...(readOnly ? ['-readonly'] : []),
    '-mountpoint',
    mount,
    file,
  )
  try {
    assert.notEqual(statSync(mount).dev, statSync(work).dev)
    callback()
  } finally {
    disk('detach', mount)
  }
}

function verifyApp(dir, id) {
  const plist = join(dir, 'Contents/Info.plist')
  const field = (key) => run('plutil', '-extract', key, 'raw', plist).trim()
  assert.equal(field('CFBundleIdentifier'), id)
  assert.equal(field('CFBundleShortVersionString'), release)
  verifyAppleSilicon(join(dir, 'Contents/MacOS/VibeOne'))
  run('codesign', '--verify', '--deep', '--strict', dir)
  accessSync(join(dir, 'Contents/Resources/vibeone-tools'), constants.X_OK)
}

function assemble() {
  run('ditto', main, app)
  symlinkSync('/Applications', join(mount, 'Applications'))
  const contents = join(target, 'VibeOne.app/Contents')
  mkdirSync(contents, { recursive: true })
  // APFS clones share identical framework blocks while preserving independent files.
  execFileSync('/bin/cp', ['-cR', join(app, 'Contents/Frameworks'), contents])
  run('rsync', '-ac', '--inplace', '--no-whole-file', '--delete', runtime + '/', target + '/')
  for (const [name, source] of files) copyFileSync(source, join(connect, name))
}

function verify() {
  assert.equal(readlinkSync(join(mount, 'Applications')), '/Applications')
  for (const [src, dest] of [
    [main, app],
    [runtime, target],
  ]) {
    // Dry run compares file checksums, permissions, symlinks and extra files.
    assert.equal(run('rsync', '-rclpni', '--delete', src + '/', dest + '/'), '')
  }
  verifyApp(app, 'org.vibeone.personal.desktop')
  const client = join(target, 'VibeOne.app')
  verifyApp(client, 'org.vibeone.chat.desktop')
  assert.ok(!existsSync(join(client, 'Contents/Resources/personal')))
  const personal = join(app, 'Contents/Resources/personal')
  for (const dir of [personal, target]) {
    accessSync(join(dir, 'vibeone-local'), constants.X_OK)
    accessSync(join(dir, 'web/index.html'), constants.R_OK)
  }
  accessSync(join(personal, 'runner/worker.cjs'), constants.R_OK)
  for (const [name, source] of files) {
    const dest = join(connect, name)
    assert.ok(lstatSync(dest).isFile())
    assert.deepEqual(readFileSync(dest), readFileSync(source))
    if (name.endsWith('.command')) accessSync(dest, constants.X_OK)
  }
}

try {
  mkdirSync(mount)
  mkdirSync(staging)
  for (const file of sources) run('ditto', '-x', '-k', join(input, file), work)
  disk(
    'create',
    '-size',
    '2g',
    '-fs',
    'APFS',
    '-type',
    'SPARSE',
    '-nospotlight',
    '-volname',
    'VibeOne',
    sparse,
  )
  withVolume(sparse, false, assemble)
  disk('convert', sparse, '-format', 'UDZO', '-o', image)
  disk('verify', image)
  withVolume(image, true, verify)
  await writeChecksum(image)
  renameSync(staging, output)
  console.log('Verified VibeOne ' + release, join(output, packages.macos))
} finally {
  // If detach failed, never recurse through the active volume.
  if (!existsSync(mount) || statSync(mount).dev === statSync(work).dev)
    rmSync(work, { recursive: true, force: true })
  else console.error('Volume still attached. Eject before cleanup:', mount)
}
