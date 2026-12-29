import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import test from 'node:test'
import { stage } from '../apps/web/chat/stage.mjs'
import { checkKit } from './chat-catalog-kit.mjs'
import { packageHosts } from './chat-archive.mjs'
import { verifyChecksum } from './release-files.mjs'

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'vo archive-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const web = join(dir, 'web')
  await mkdir(join(web, 'assets'), { recursive: true })
  await writeFile(join(web, 'index.html'), '<!DOCTYPE html>')
  await writeFile(join(web, 'THIRD_PARTY_NOTICES.json'), '[]')
  await writeFile(join(web, 'assets', 'index-hash.js'), '// web')
  await stage([], null, web)
  const binaries = {}
  for (const name of ['vibeone-local', 'chat-host', 'vibeone-chat', 'vibeone-history-import']) {
    binaries[name] = join(dir, name)
    await writeFile(binaries[name], name, { mode: 0o755 })
  }
  return { binaries, web, out: join(dir, 'out'), dir }
}

test('one Unix archive extracts to a single folder with independent local and server catalogs', async (t) => {
  const opts = await setup(t)
  const archive = await packageHosts(opts)
  const filename = basename(archive)
  assert.equal(
    filename,
    process.platform === 'linux' && process.arch === 'x64'
      ? 'VibeOne-Linux-x64.tar.gz'
      : 'VibeOne-' +
          (process.platform === 'linux' ? 'Linux' : 'Darwin') +
          '-' +
          process.arch +
          '.tar.gz',
  )
  await verifyChecksum(archive)
  assert.deepEqual((await readdir(opts.out)).sort(), [filename, filename + '.sha256'])
  const folder = filename.slice(0, -7)
  const extract = join(opts.dir, 'extracted')
  await mkdir(extract)
  execFileSync('tar', ['-xzf', archive, '-C', extract])
  assert.deepEqual(await readdir(extract), [folder])
  const root = join(extract, folder)
  assert.deepEqual((await readdir(root)).sort(), [
    'README.md',
    'README.zh-CN.md',
    'agent',
    'local',
    'plugins',
    'server',
    'tools',
  ])
  for (const name of [
    'local/vibeone-local',
    'server/chat-host',
    'tools/vibeone-chat',
    'tools/vibeone-history-import',
  ]) {
    const file = join(root, name)
    assert.ok((await stat(file)).mode & 0o100)
    assert.equal(await readFile(file, 'utf8'), basename(name))
  }
  await checkKit(opts.web)
  await checkKit(join(root, 'server/web'))
  await checkKit(join(root, 'local/web'), 'personal')
  const catalog = (dir) => readFile(join(root, dir, 'apps/catalog.json'), 'utf8')
  assert.equal(await catalog('plugins'), await catalog('local/web/assets'))
  assert.ok((await stat(join(root, 'agent/chat/main.ts'))).size > 0)
  assert.ok((await stat(join(root, 'agent/package-lock.json'))).size > 0)
  await assert.rejects(packageHosts(opts), /new output directory/)
  await verifyChecksum(archive)
})

test('a missing executable bit, stray web state or link stops assembly', async (t) => {
  const opts = await setup(t)
  const host = opts.binaries['chat-host']
  await chmod(host, 0o644)
  await assert.rejects(packageHosts(opts), /executable/)
  await chmod(host, 0o755)
  const stray = join(opts.web, 'owner.key')
  await writeFile(stray, 'fixture')
  await assert.rejects(packageHosts(opts), /web input/)
  await rm(stray)
  await symlink(host, join(opts.web, 'assets/alias.js'))
  await assert.rejects(packageHosts(opts), /web input/)
  await assert.rejects(stat(opts.out), /ENOENT/)
})
