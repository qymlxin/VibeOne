import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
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
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { claudeManifests, prepareNodeKit } from './chat-node-kit.mjs'

const repo = fileURLToPath(new URL('../', import.meta.url))
const sources = [
  'claude.ts',
  'codex.ts',
  'decisions.ts',
  'doctor.ts',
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

test('the optional desktop component only downloads the locked Claude subtree', async () => {
  const files = await claudeManifests()
  assert.deepEqual([...files.keys()], ['package.json', 'package-lock.json'])
  const pkg = JSON.parse(files.get('package.json')),
    lock = JSON.parse(files.get('package-lock.json'))
  const source = (await json(join(repo, 'package-lock.json'))).packages
  assert.deepEqual(Object.keys(pkg.dependencies), ['@anthropic-ai/claude-agent-sdk', 'zod'])
  assert.deepEqual(lock.packages[''].dependencies, pkg.dependencies)
  for (const [name, data] of Object.entries(lock.packages)) {
    if (!name) continue
    assert.ok(!name.includes('@openai/'))
    assert.deepEqual(data, source[name])
    assert.match(data.resolved, /^https:\/\/registry\.npmjs\.org\//)
    assert.match(data.integrity, /^sha512-/)
  }
  assert.ok(lock.packages['node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64'])
  assert.ok(lock.packages['node_modules/@anthropic-ai/claude-agent-sdk-darwin-x64'])
})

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
  ]) {
    assert.ok(lock.packages['node_modules/' + name], name)
  }
  for (const sdk of ['@openai/codex', '@anthropic-ai/claude-agent-sdk']) {
    const prefix = 'node_modules/' + sdk + '-'
    const targets = [
      'darwin-arm64',
      'darwin-x64',
      'linux-arm64',
      'linux-x64',
      'win32-arm64',
      'win32-x64',
    ]
    if (sdk === '@anthropic-ai/claude-agent-sdk') targets.push('linux-arm64-musl', 'linux-x64-musl')
    for (const target of targets) assert.ok(lock.packages[prefix + target]?.optional, target)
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
    (p) =>
      (p['node_modules/@anthropic-ai/sdk'].peerDependencies.zod = 'https://example.invalid/hidden'),
    (p) =>
      (p['node_modules/@modelcontextprotocol/sdk'].peerDependencies['@cfworker/json-schema'] =
        'file:./synthetic'),
    (p) => (p['node_modules/@anthropic-ai/sdk'].peerDependencies.zod = '..'),
    (p) => (p['node_modules/@openai/codex'].bin.codex = '../route'),
    (p) => delete p['node_modules/@openai/codex'].optionalDependencies['@openai/codex-linux-arm64'],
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

test('an uninstalled source archive reports missing SDKs without running installers', async (t) => {
  const base = await temporary(t)
  const kit = join(base, 'uninstalled')
  await mkdir(kit)
  await prepareNodeKit(kit)
  const result = await promisify(execFile)(
    process.execPath,
    [
      '--experimental-strip-types',
      '--permission',
      '--allow-fs-read=' + kit,
      'chat/main.ts',
      '--doctor',
    ],
    { cwd: kit, env: { HOME: base }, timeout: 10_000 },
  ).catch((err) => err)
  assert.equal(result.code, 1)
  assert.ok(!result.stderr)
  const report = JSON.parse(result.stdout)
  assert.equal(report.mode, 'offline')
  assert.equal(report.ready, false)
  assert.deepEqual(report.checks.slice(-2), [
    { id: 'codexSdk', ok: false },
    { id: 'claudeSdk', ok: false },
  ])
  assert.deepEqual((await readdir(kit)).sort(), [
    'README.md',
    'README.zh-CN.md',
    'chat',
    'package-lock.json',
    'package.json',
  ])
})

// The default tests are offline. Only this opt-in probe may install the official packages.
if (process.env.CHAT_NODE_KIT_INSTALL === '1') {
  test('a clean npm installation supports configuration checks without Host or model work', async (t) => {
    const base = await temporary(t)
    const [source, kit, home, workspace, state] = await Promise.all(
      ['stage', 'install', 'home', 'workspace', 'state'].map(async (name) => {
        const dir = join(base, name)
        await mkdir(dir, { mode: 0o700 })
        return dir
      }),
    )
    const run = promisify(execFile)
    const archive = join(base, 'node-source.tar.gz')
    const env = { HOME: home, PATH: dirname(process.execPath) + ':/usr/bin:/bin' }
    const entries = await prepareNodeKit(source)
    await run('tar', ['-czf', archive, ...entries], { cwd: source, env })
    const list = await run('tar', ['-tzf', archive], { cwd: source, env })
    assert.deepEqual(list.stdout.trim().split('\n').sort(), files)
    await run('tar', ['-xzf', archive], { cwd: kit, env })
    const npm = {
      ...env,
      npm_config_registry: 'https://registry.npmjs.org/',
      npm_config_cache: join(base, 'cache'),
      npm_config_globalconfig: join(base, 'global-npmrc'),
      npm_config_userconfig: join(base, 'user-npmrc'),
    }
    await writeFile(npm.npm_config_userconfig, '')
    await writeFile(npm.npm_config_globalconfig, '')
    const opts = { cwd: kit, env: npm, timeout: 600_000 }
    await run('npm', ['ci', '--no-audit', '--no-fund'], opts)
    await run('npm', ['ls', '--all', '--offline'], opts)
    const lock = (await json(join(kit, 'package-lock.json'))).packages
    const target = process.platform + '-' + process.arch
    const platform = ['@openai/codex-' + target, '@anthropic-ai/claude-agent-sdk-' + target]
    for (const name of [...Object.keys(lock[''].dependencies), ...platform]) {
      const path = 'node_modules/' + name
      const installed = await json(join(kit, path, 'package.json'))
      assert.equal(installed.version, lock[path].version)
    }

    let attempts = 0
    const host = createServer((socket) => {
      attempts++
      socket.destroy()
    })
    host.listen(0, '127.0.0.1')
    await once(host, 'listening')
    t.after(() => host.close())
    const synthetic = () => randomBytes(32).toString('hex')
    const settings = {
      ...env,
      CHAT_ORIGIN: 'http://127.0.0.1:' + host.address().port,
      CHAT_PROJECT: 'VO',
      CHAT_INSTANCE: 'probe',
      CHAT_NODE: synthetic(),
      CHAT_WORKSPACE: workspace,
      CHAT_STATE: state,
    }
    for (const engines of [[], ['codex'], ['claude'], ['codex', 'claude']]) {
      const keys = {}
      if (engines.includes('codex')) keys.OPENAI_API_KEY = synthetic()
      if (engines.includes('claude')) keys.ANTHROPIC_API_KEY = synthetic()
      const diagnostic = await run(
        process.execPath,
        [
          '--experimental-strip-types',
          '--permission',
          '--allow-fs-read=' + kit,
          'chat/main.ts',
          '--doctor',
        ],
        { env: { ...settings, ...keys }, cwd: kit, timeout: 10_000 },
      ).catch((err) => err)
      assert.equal(diagnostic.code, engines.length ? undefined : 1)
      const expected = {
        mode: 'offline',
        ready: engines.length > 0,
        checks: [
          'origin',
          'project',
          'instance',
          'credentials',
          'flags',
          'paths',
          'codexSdk',
          'claudeSdk',
        ].map((id) => ({ id, ok: id !== 'credentials' || engines.length > 0 })),
        unchecked: ['filesystem', 'host', 'login', 'models', 'quota'],
      }
      assert.ok(
        !diagnostic.stderr && diagnostic.stdout === JSON.stringify(expected) + '\n',
        'unexpected diagnostic output',
      )
      const result = await run(
        process.execPath,
        ['--experimental-strip-types', 'chat/main.ts', '--check'],
        { env: { ...settings, ...keys }, cwd: kit, timeout: 10_000 },
      ).catch((err) => err)
      const { stdout, stderr } = result
      for (const key of [settings.CHAT_NODE, ...Object.values(keys)])
        assert.ok(
          !(stdout + stderr).includes(key),
          'configuration output contained a synthetic credential',
        )
      if (engines.length) {
        assert.equal(result.code, undefined)
        assert.deepEqual(JSON.parse(stdout), {
          project: 'VO',
          instance: 'probe',
          engines,
          edit: false,
        })
      } else {
        assert.equal(result.code, 1)
        assert.equal(stdout, '')
      }
    }
    assert.deepEqual(await readdir(state), [])
    assert.deepEqual(await readdir(workspace), [])
    assert.equal(attempts, 0)
  })
}
