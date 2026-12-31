import test from 'node:test'
import assert from 'node:assert/strict'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { detector, verifyExecutables } from './detect.mjs'

test('local command detection checks executable files and installer links without invoking them', async (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'local commands ')))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const dirs = [
    '.local/bin',
    '.node/node_global/bin',
    '.npm-global/bin',
    '.bun/bin',
    'bin',
    'Library/pnpm',
    '.local/share/pnpm',
    '.local/share/fnm/aliases/default/bin',
    '.yarn/bin',
    'system',
  ]
  const flag = join(home, 'executed')
  for (const dir of dirs) {
    const folder = join(home, dir)
    const detect = detector(home, ':relative:' + join(home, 'custom'), [join(home, 'system')])
    const command = join(folder, 'codex')
    const installer = join(folder, 'claude')
    mkdirSync(dirname(command), { recursive: true })
    mkdirSync(installer)
    writeFileSync(command, '#!/bin/sh\ntouch "' + flag + '"\n', { mode: 0o600 })
    assert.deepEqual(await detect(), { codex: null, claude: null })
    chmodSync(command, 0o700)
    const snapshot = await detect()
    assert.equal(snapshot.codex.path, command)
    assert.equal(snapshot.claude, null)
    rmSync(installer, { recursive: true })
    symlinkSync(command, installer)
    const linked = await detect()
    assert.deepEqual(linked.codex, snapshot.codex)
    assert.equal(linked.claude.path, installer)
    assert.equal(linked.claude.target, command)
    rmSync(command)
    assert.deepEqual(await detect(), { codex: null, claude: null })
    assert.equal(existsSync(flag), false)
    rmSync(installer)
  }
})

test('Finder sees version-specific NVM installs but skips aliases and unrelated directories', async (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'versions ')))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const detect = detector(home, '', [])
  const root = join(home, '.nvm/versions/node')
  const flag = join(home, 'invoked')
  const command = (dir, name) => {
    const bin = join(dir, 'bin')
    mkdirSync(bin, { recursive: true })
    writeFileSync(join(bin, name), '#!/bin/sh\ntouch "' + flag + '"\n', { mode: 0o700 })
  }
  command(join(root, 'default'), 'codex')
  command(join(root, 'v20.3.0-rc'), 'claude')
  const outside = join(home, 'outside')
  command(outside, 'claude')
  symlinkSync(outside, join(root, 'v21.0.0'))
  mkdirSync(join(root, 'v19.0.0'))
  symlinkSync(join(outside, 'bin'), join(root, 'v19.0.0/bin'))
  assert.deepEqual(await detect(), { codex: null, claude: null })
  command(join(root, 'v22.10.0'), 'claude')
  command(join(root, 'v24.15.0'), 'codex')
  const found = await detect()
  assert.equal(found.codex.path, join(root, 'v24.15.0/bin/codex'))
  assert.equal(found.claude.path, join(root, 'v22.10.0/bin/claude'))
  rmSync(join(root, 'v22.10.0'), { recursive: true })
  assert.deepEqual(await detect(), { codex: found.codex, claude: null })
  assert.equal(existsSync(flag), false)
})

test('a project PATH entry, insecure files and private data links cannot supply an agent', async (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'clean path ')))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const bin = join(home, '.local/bin')
  const injected = join(home, 'repo/node_modules/.bin')
  const data = join(home, 'VibeOne-personal-v1')
  for (const dir of [bin, injected, data]) mkdirSync(dir, { recursive: true })
  const inspect = detector(home, injected, [])
  writeFileSync(join(injected, 'codex'), 'project', { mode: 0o700 })
  writeFileSync(join(data, 'claude'), 'cached component', { mode: 0o700 })
  symlinkSync(join(data, 'claude'), join(bin, 'claude'))
  assert.deepEqual(await inspect(), { codex: null, claude: null })
  const fake = join(bin, 'codex')
  writeFileSync(fake, 'insecure')
  for (const mode of [0o777, 0o775, 0o4700]) {
    chmodSync(fake, mode)
    assert.equal((await inspect()).codex, null)
  }
  chmodSync(fake, 0o700)
  chmodSync(bin, 0o777)
  assert.equal((await inspect()).codex, null)
})

test('npm commands require a separately trusted node and pin both links and target identities', async (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'npm agent ')))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const bin = join(home, '.local/bin')
  const command = join(bin, 'codex')
  const target = join(home, 'codex.js')
  const node = join(bin, 'node')
  const inspect = detector(home, '', [])
  mkdirSync(bin, { recursive: true })
  writeFileSync(target, '#!/usr/bin/env node', { mode: 0o700 })
  symlinkSync(target, command)
  assert.equal((await inspect()).codex, null)
  writeFileSync(node, 'node', { mode: 0o700 })
  const { codex } = await inspect()
  assert.equal(codex.path, command)
  assert.equal(codex.target, target)
  assert.equal(codex.node.path, node)
  const selection = { home, workspace: join(home, 'project'), codex: true, claude: false }
  const verify = () => verifyExecutables({ codex }, selection)
  verify()
  assert.throws(() => verifyExecutables({ codex }, { ...selection, workspace: bin }), /sdk/)
  rmSync(command)
  symlinkSync(target, command)
  assert.throws(verify, /sdk/)
  const fresh = (await inspect()).codex
  chmodSync(node, 0o777)
  assert.equal((await inspect()).codex, null)
  assert.throws(() => verifyExecutables({ codex: fresh }, selection), /sdk/)
})

test('project-selecting version shims cannot stand in for a pinned installation', async (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'shim ')))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const dirs = ['.volta/bin', '.asdf/shims', '.local/share/mise/shims'].map((dir) =>
    join(home, dir),
  )
  for (const dir of dirs) {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'codex'), 'shim', { mode: 0o700 })
  }
  mkdirSync(join(home, 'bin'))
  symlinkSync(join(dirs[0], 'codex'), join(home, 'bin/claude'))
  assert.deepEqual(await detector(home, dirs.join(':'), [])(), { codex: null, claude: null })
})

test('a separate npm prefix uses a pinned node from a known location, never the project PATH', async (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'npm prefix ')))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const workspace = join(home, 'project')
  const prefix = join(home, '.node/node_global/bin')
  const bin = join(home, '.local/bin')
  const inspect = detector(home, workspace, [])
  for (const dir of [bin, prefix, workspace]) mkdirSync(dir, { recursive: true })
  const js = join(home, 'cli.js')
  writeFileSync(js, 'script', { mode: 0o700 })
  symlinkSync(js, join(prefix, 'claude'))
  const node = join(workspace, 'node')
  writeFileSync(node, 'project', { mode: 0o700 })
  assert.equal((await inspect()).claude, null)
  const selected = { home, workspace, claude: true, codex: false }
  const trusted = join(bin, 'node')
  symlinkSync(node, trusted)
  const linked = (await inspect()).claude
  assert.ok(linked)
  assert.throws(() => verifyExecutables({ claude: linked }, selected), /sdk/)
  rmSync(trusted)
  writeFileSync(trusted, 'trusted', { mode: 0o700 })
  const { claude } = await inspect()
  assert.equal(claude.node.path, trusted)
  verifyExecutables({ claude }, selected)
  const sibling = join(prefix, 'node')
  writeFileSync(sibling, 'preferred', { mode: 0o700 })
  assert.throws(() => verifyExecutables({ claude }, selected), /sdk/)
  assert.equal((await inspect()).claude.node.path, sibling)
  chmodSync(sibling, 0o777)
  assert.equal((await inspect()).claude, null)
})
