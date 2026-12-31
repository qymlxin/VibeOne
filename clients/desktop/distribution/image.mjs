// Package only the tested, signed desktop app. Independent clients stay in
// development and compatibility checks, outside the public disk image.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { verifyAppleSilicon } from './architecture.mjs'
import { runnerInventory } from '../quick/integrity.mjs'
import {
  packages,
  verifyChecksum,
  version,
  writeChecksum,
} from '../../../scripts/release-files.mjs'

const run = (name, ...args) => execFileSync('/usr/bin/' + name, args, { encoding: 'utf8' })
const disk = (...args) => run('hdiutil', ...args, '-quiet')

async function withVolume(file, mount, readOnly, callback) {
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
    assert.notEqual(statSync(mount).dev, statSync(dirname(mount)).dev)
    await callback()
  } finally {
    disk('detach', mount)
  }
}

export async function verifyImageLayout(volume) {
  const root = realpathSync(volume)
  const visible = readdirSync(root)
    .filter((name) => !name.startsWith('.'))
    .sort()
  assert.deepEqual(visible, ['Applications', 'VibeOne.app'])
  assert.equal(readlinkSync(join(root, 'Applications')), '/Applications')
  const personal = join(root, 'VibeOne.app/Contents/Resources/personal')
  assert.equal(realpathSync(personal), personal)
  assert.deepEqual(readdirSync(personal).sort(), [
    'empty-repository',
    'runner',
    'vibeone-local',
    'web',
  ])
  for (const [name, mode] of [
    ['vibeone-local', constants.X_OK],
    ['web/index.html', constants.R_OK],
  ]) {
    const file = join(personal, name)
    assert.ok(lstatSync(file).isFile())
    accessSync(file, mode)
  }
  await runnerInventory(join(personal, 'runner'))
}

function verifyApp(app, release) {
  const plist = join(app, 'Contents/Info.plist')
  const field = (key) => run('plutil', '-extract', key, 'raw', plist).trim()
  assert.equal(field('CFBundleIdentifier'), 'org.vibeone.personal.desktop')
  assert.equal(field('CFBundleShortVersionString'), release)
  for (const name of [
    'MacOS/VibeOne',
    'Resources/vibeone-tools',
    'Resources/personal/vibeone-local',
  ]) {
    const file = join(app, 'Contents', name)
    accessSync(file, constants.X_OK)
    verifyAppleSilicon(file)
  }
  run('codesign', '--verify', '--deep', '--strict', app)
}

async function buildImage() {
  if (process.platform !== 'darwin' || process.arch !== 'arm64')
    throw Error('Build the macOS image on Apple Silicon')
  const { values } = parseArgs({
    options: { input: { type: 'string' }, output: { type: 'string' } },
  })
  const here = fileURLToPath(new URL('.', import.meta.url))
  const input = resolve(values.input ?? join(here, '../dist'))
  const output = resolve(values.output ?? join(here, '../../../dist/macos'))
  if (existsSync(output)) throw Error('Choose a new output directory: ' + output)
  const release = await version()
  const source = join(input, 'VibeOne-personal-mac.zip')
  await verifyChecksum(source)

  mkdirSync(dirname(output), { recursive: true })
  const work = mkdtempSync(join(dirname(output), '.macos-'))
  const mount = join(work, 'volume')
  const staging = join(work, 'publish')
  const sparse = join(work, 'installer.sparseimage')
  const image = join(staging, packages.macos)
  const main = join(work, 'VibeOne.app')
  const app = join(mount, 'VibeOne.app')
  try {
    mkdirSync(mount)
    mkdirSync(staging)
    run('ditto', '-x', '-k', source, work)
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
    await withVolume(sparse, mount, false, () => {
      run('ditto', main, app)
      symlinkSync('/Applications', join(mount, 'Applications'))
    })
    disk('convert', sparse, '-format', 'ULMO', '-o', image)
    disk('verify', image)
    await withVolume(image, mount, true, async () => {
      await verifyImageLayout(mount)
      // Compare every byte, permission and symlink with the extracted test input.
      assert.equal(run('rsync', '-rclpni', '--delete', main + '/', app + '/'), '')
      verifyApp(app, release)
    })
    await writeChecksum(image)
    renameSync(staging, output)
    console.log('Verified VibeOne ' + release, join(output, packages.macos))
  } finally {
    // If detach failed, never recurse through the active volume.
    if (!existsSync(mount) || statSync(mount).dev === statSync(work).dev)
      rmSync(work, { recursive: true, force: true })
    else console.error('Volume still attached. Eject before cleanup:', mount)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await buildImage()
