import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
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
