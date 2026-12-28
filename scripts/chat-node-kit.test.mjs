import assert from 'node:assert/strict'
import {
  copyFile,
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { prepareNodeKit } from './chat-node-kit.mjs'

const repo = fileURLToPath(new URL('../', import.meta.url))
const sources = [
  'claude.ts',
  'codex.ts',
  'decisions.ts',
  'host.ts',
  'main.ts',
  'node.ts',
  'public.ts',
  'session-roots.ts',
  'settings.ts',
]
const guides = ['README.md', 'README.zh-CN.md']
const copies = [
  ...sources.map((name) => ['apps/runner/chat/' + name, 'chat/' + name]),
  ...guides.map((name) => ['deploy/chat/node-kit/' + name, name]),
]
const files = [...copies.map(([, name]) => name), 'package.json', 'package-lock.json'].sort()
const json = async (path) => JSON.parse(await readFile(path, 'utf8'))

async function temporary(t) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'vo-node-kit-')))
  t.after(() => rm(base, { force: true, recursive: true }))
  return base
}

async function fixture(t) {
  const root = await temporary(t)
  const script = 'scripts/chat-node-kit.mjs'
  for (const path of [
    script,
    'apps/runner/package.json',
    'package-lock.json',
    ...copies.map(([name]) => name),
  ]) {
    const dest = join(root, path)
    await mkdir(dirname(dest), { recursive: true })
    await copyFile(join(repo, path), dest)
  }
  const out = join(root, 'out')
  await mkdir(out)
  const { prepareNodeKit: build } = await import(pathToFileURL(join(root, script)))
  return { root, out, build }
}

test('standalone kit contains only reviewed source and guides and a reproducible npm closure', async (t) => {
  const { root, out, build } = await fixture(t)
  for (const path of [
    'apps/runner/chat/extra.ts',
    'apps/runner/.env',
    'deploy/chat/node-kit/.npmrc',
  ]) {
    await writeFile(join(root, path), 'synthetic-unrelated-setting')
  }
  const entries = await build(out)
  assert.deepEqual([...entries].sort(), files)
  const actual = await readdir(out, { recursive: true, withFileTypes: true })
  assert.equal(actual.length, files.length + 1)
  assert.ok(actual.every((file) => file.isFile() || (file.isDirectory() && file.name === 'chat')))
  for (const [source, target] of copies) {
    assert.deepEqual(await readFile(join(out, target)), await readFile(join(repo, source)))
  }
  const repeat = join(root, 'repeat')
  await mkdir(repeat)
  assert.deepEqual(await prepareNodeKit(repeat), entries)
  for (const name of entries) {
    assert.deepEqual(await readFile(join(repeat, name)), await readFile(join(out, name)))
  }
  const runner = await json(join(root, 'apps/runner/package.json'))
  assert.deepEqual(Object.keys(runner.dependencies).sort(), [
    '@anthropic-ai/claude-agent-sdk',
    '@openai/codex-sdk',
    'zod',
  ])
  const rootEntry = {
    name: '@vibeone/chat-node-source',
    version: runner.version,
    dependencies: runner.dependencies,
    engines: { node: '>=22.18.0' },
  }
  assert.deepEqual(await json(join(out, 'package.json')), {
    ...rootEntry,
    private: true,
    type: 'module',
  })
  const lock = await json(join(out, 'package-lock.json'))
  assert.equal(lock.lockfileVersion, 3)
  assert.deepEqual(lock.packages[''], rootEntry)
  const original = (await json(join(root, 'package-lock.json'))).packages
  for (const [path, entry] of Object.entries(lock.packages)) {
    if (!path) continue
    assert.ok(path.startsWith('node_modules/'))
    assert.deepEqual(entry, original[path])
    assert.match(entry.resolved, /^https:\/\/registry\.npmjs\.org\//)
    assert.match(entry.integrity, /^sha512-/)
    assert.ok(!entry.dev && !entry.link && !entry.hasInstallScript)
  }
  for (const name of [
    '@anthropic-ai/sdk',
    '@modelcontextprotocol/sdk',
    'express/node_modules/content-type',
    '@openai/codex-linux-x64',
    '@anthropic-ai/claude-agent-sdk-darwin-arm64',
  ]) {
    assert.ok(lock.packages['node_modules/' + name], name)
  }
  for (const name of ['react', 'typescript', 'electron', 'esbuild', '@vibeone/runner', 'vite']) {
    assert.ok(!lock.packages['node_modules/' + name])
  }
})

test('rejects output collisions and linked or oversized source before writing', async (t) => {
  const { root, out, build } = await fixture(t)
  await assert.rejects(build('.'))
  const alias = join(root, 'alias')
  await symlink(out, alias)
  await assert.rejects(build(alias))
  const existing = join(out, 'package.json')
  await writeFile(existing, 'do not overwrite')
  await assert.rejects(build(out))
  assert.equal(await readFile(existing, 'utf8'), 'do not overwrite')
  await rm(existing)
  const source = join(root, 'apps/runner/chat/main.ts')
  const other = join(root, 'other')
  await writeFile(other, 'do not copy')
  for (const create of [symlink, link]) {
    await rm(source)
    await create(other, source)
    await assert.rejects(build(out))
    assert.deepEqual(await readdir(out), [])
  }
  await rm(source)
  await writeFile(source, Buffer.alloc(1024 * 1024 + 1))
  await assert.rejects(build(out))
  assert.deepEqual(await readdir(out), [])
  const folder = join(root, 'apps/runner/chat')
  await rm(folder, { recursive: true })
  await symlink(join(repo, 'apps/runner/chat'), folder)
  await assert.rejects(build(out))
  assert.deepEqual(await readdir(out), [])
})

test('rejects divergent manifest, missing dependencies and untrusted lock entries', async (t) => {
  const { root, out, build } = await fixture(t)
  const path = join(root, 'package-lock.json')
  const lock = await json(path)
  const sdk = 'node_modules/@openai/codex-sdk'
  for (const change of [
    (p) => (p['apps/runner'].dependencies.zod = '*'),
    (p) => (p[sdk].version = '0.0.0'),
    (p) => (p[sdk].resolved = 'https://example.invalid/sdk.tgz'),
    (p) => (p[sdk].link = true),
    (p) => (p[sdk].hasInstallScript = true),
    (p) => (p[sdk].integrity = 'sha512-short'),
    (p) => (p[sdk].dependencies['@openai/codex'] = 'file:../cli'),
    (p) => delete p['node_modules/@openai/codex-linux-x64'],
    (p) => delete p['node_modules/@anthropic-ai/sdk'],
  ]) {
    const changed = structuredClone(lock)
    change(changed.packages)
    await writeFile(path, JSON.stringify(changed))
    await assert.rejects(build(out))
    assert.deepEqual(await readdir(out), [])
  }
  const runner = join(root, 'apps/runner/package.json')
  const manifest = await json(runner)
  manifest.dependencies.unreviewed = '1.0.0'
  lock.packages['apps/runner'].dependencies.unreviewed = '1.0.0'
  await writeFile(runner, JSON.stringify(manifest))
  await writeFile(path, JSON.stringify(lock))
  await assert.rejects(build(out))
  assert.deepEqual(await readdir(out), [])
})
