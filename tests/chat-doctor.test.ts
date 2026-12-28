import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Failure, settings, settingsChecks } from '../apps/runner/chat/settings.ts'

function sample(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'vo-node-doctor-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const value = () => randomBytes(32).toString('hex')
  const env = {
    CHAT_ORIGIN: 'https://' + value() + '.invalid',
    CHAT_PROJECT: 'P' + value().slice(0, 18),
    CHAT_INSTANCE: value(),
    CHAT_NODE: value(),
    OPENAI_API_KEY: value(),
    ANTHROPIC_API_KEY: value(),
    CHAT_STATE: join(root, 'state'),
    CHAT_WORKSPACE: join(root, 'workspace'),
  }
  return { root, env }
}

const good = {
  origin: true,
  project: true,
  instance: true,
  credentials: true,
  flags: true,
  paths: true,
}

test('static input checks retain the accepted runtime formats without creating state', (t) => {
  const { root, env } = sample(t)
  assert.deepEqual(settingsChecks(env), good)
  assert.deepEqual(readdirSync(root), [])
  mkdirSync(env.CHAT_WORKSPACE)
  const map = join(root, 'routing.json')
  writeFileSync(map, '[]', { mode: 0o600 })
  for (const values of [
    {
      CHAT_ORIGIN: 'http://[::1]:9876',
      CHAT_PROJECT: 'P' + '2'.repeat(47),
      CHAT_INSTANCE: '_'.repeat(64),
    },
    { CHAT_ORIGIN: 'http://localhost', ANTHROPIC_API_KEY: '', OPENAI_API_KEY: 'A'.repeat(32) },
    { CHAT_ORIGIN: 'http://127.0.0.1', OPENAI_API_KEY: '', ANTHROPIC_API_KEY: 'B'.repeat(4096) },
    { CHAT_EDIT: '1', CHAT_INTERACTIVE: '1', CHAT_SESSION_ROOTS: map },
  ]) {
    const value = { ...env, ...values }
    assert.deepEqual(settingsChecks(value), good)
    const current = settings(value)
    assert.equal(current.project, value.CHAT_PROJECT)
    assert.equal(current.instance, value.CHAT_INSTANCE)
    assert.equal(current.edit, values.CHAT_EDIT === '1')
    assert.equal(current.interactive, values.CHAT_INTERACTIVE === '1')
  }
  assert.deepEqual(readdirSync(env.CHAT_STATE), [])
})

test('input checks never enumerate the environment or inspect unrelated settings', (t) => {
  const { env } = sample(t)
  const allowed = new Set([
    ...Object.keys(env),
    'CHAT_EDIT',
    'CHAT_INTERACTIVE',
    'CHAT_SESSION_ROOTS',
  ])
  const narrow = new Proxy(env, {
    ownKeys() {
      throw Error('environment enumeration')
    },
    get(target, name) {
      if (typeof name !== 'string' || !allowed.has(name)) throw Error('unrelated setting')
      return Reflect.get(target, name)
    },
  })
  assert.deepEqual(settingsChecks(narrow), good)
})

test('rejected settings fail the matching static item and still fail at runtime', (t) => {
  const { root, env } = sample(t)
  mkdirSync(env.CHAT_WORKSPACE)
  const bad: [keyof typeof good, NodeJS.ProcessEnv][] = [
    ['origin', { CHAT_ORIGIN: 'http://example.invalid' }],
    ['origin', { CHAT_ORIGIN: 'https://example.invalid/' }],
    ['origin', { CHAT_ORIGIN: 'https://user@example.invalid' }],
    ['project', { CHAT_PROJECT: '1Invalid' }],
    ['project', { CHAT_PROJECT: 'P'.repeat(49) }],
    ['instance', { CHAT_INSTANCE: 'invalid name' }],
    ['instance', { CHAT_INSTANCE: 'I'.repeat(65) }],
    ['credentials', { CHAT_NODE: 'short' }],
    ['credentials', { OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '' }],
    ['credentials', { OPENAI_API_KEY: env.CHAT_NODE }],
    ['credentials', { ANTHROPIC_API_KEY: env.OPENAI_API_KEY }],
    ['credentials', { OPENAI_API_KEY: 'a'.repeat(4097) }],
    ['credentials', { OPENAI_API_KEY: 'misplaced space' + env.OPENAI_API_KEY }],
    ['flags', { CHAT_EDIT: 'yes' }],
    ['flags', { CHAT_INTERACTIVE: 'false' }],
    ['paths', { CHAT_WORKSPACE: 'workspace' }],
    ['paths', { CHAT_STATE: '' }],
    ['paths', { CHAT_SESSION_ROOTS: 'routing.json' }],
    ['paths', { CHAT_SESSION_ROOTS: root + '/../routing.json' }],
  ]
  for (const [id, override] of bad) {
    const value = { ...env, ...override }
    assert.deepEqual(settingsChecks(value), { ...good, [id]: false })
    assert.throws(() => settings(value), Failure)
  }
  const malformed = { ...env, CHAT_ORIGIN: 'malformed' }
  assert.deepEqual(settingsChecks(malformed), { ...good, origin: false })
  assert.throws(() => settings(malformed), TypeError)
  assert.deepEqual(readdirSync(root), ['workspace'])
})

const repo = fileURLToPath(new URL('../', import.meta.url))
const code = join(repo, 'apps/runner')
const modules = join(repo, 'node_modules')
const ids = [...Object.keys(good), 'codexSdk', 'claudeSdk']

function invoke(env: NodeJS.ProcessEnv, allow = [code, modules], args = ['--doctor']) {
  return spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      '--permission',
      ...allow.map((path) => '--allow-fs-read=' + path),
      join(code, 'chat/main.ts'),
      ...args,
    ],
    { env, encoding: 'utf8', timeout: 10_000, maxBuffer: 8192 },
  )
}

function report(env: NodeJS.ProcessEnv, failures: string[], allow?: string[]) {
  const result = invoke(env, allow)
  assert.equal(result.status, failures.length ? 1 : 0)
  assert.ok(!result.stderr)
  const expected =
    JSON.stringify({
      mode: 'offline',
      ready: !failures.length,
      checks: ids.map((id) => ({ id, ok: !failures.includes(id) })),
      unchecked: ['filesystem', 'host', 'login', 'models', 'quota'],
    }) + '\n'
  // A failed redaction assertion must never include any unexpected output.
  assert.ok(expected === result.stdout, 'doctor output deviated from the fixed status fields')
}

test('doctor uses public imports and never needs access to state, sessions, workspace or user files', (t) => {
  const { root, env } = sample(t)
  const isolated = {
    ...env,
    HOME: root,
    CHAT_SESSION_ROOTS: join(root, 'unreadable-mapping.json'),
    CHAT_EDIT: '1',
    CHAT_INTERACTIVE: '1',
  }
  report(isolated, [])
  report({ ...isolated, ANTHROPIC_API_KEY: '' }, [])
  report({ ...isolated, OPENAI_API_KEY: '' }, [])
  report(
    {
      ...isolated,
      CHAT_ORIGIN: env.OPENAI_API_KEY + '?\n' + env.CHAT_NODE,
      CHAT_PROJECT: env.CHAT_PROJECT + '!',
      CHAT_INSTANCE: '\x1b[31m' + env.CHAT_INSTANCE,
      ANTHROPIC_API_KEY: env.OPENAI_API_KEY,
      CHAT_EDIT: 'trace',
      CHAT_WORKSPACE: env.CHAT_NODE,
    },
    Object.keys(good),
  )
  assert.deepEqual(readdirSync(root), [])
})

test('doctor distinguishes unavailable SDK imports with no path or package error in its output', (t) => {
  const { root, env } = sample(t)
  report({ ...env, HOME: root }, ['claudeSdk'], [code, join(modules, '@openai')])
  report(
    { ...env, HOME: root },
    ['codexSdk'],
    [code, join(modules, '@anthropic-ai'), join(modules, 'zod')],
  )
  report({ ...env, HOME: root }, ['codexSdk', 'claudeSdk'], [code])
  report(
    { HOME: root },
    ['origin', 'project', 'instance', 'credentials', 'paths', 'codexSdk', 'claudeSdk'],
    [code],
  )
  assert.deepEqual(readdirSync(root), [])
})

test('extra arguments cannot combine actions, supply settings or trigger work', (t) => {
  const { root, env } = sample(t)
  for (const extra of ['--check', '--doctor', 'untrusted-input']) {
    const result = invoke({ ...env, HOME: root }, undefined, ['--doctor', extra])
    assert.equal(result.status, 1)
    assert.ok(!result.stdout)
    assert.equal(
      result.stderr,
      'Chat node unavailable. Check the node settings, workspace, state directory and Host access.\n',
    )
  }
  assert.deepEqual(readdirSync(root), [])
})
