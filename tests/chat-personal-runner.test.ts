import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { randomBytes } from 'node:crypto'
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { personalSettings } from '../apps/runner/personal/config.ts'
import { enginesFor, settings } from '../apps/runner/chat/settings.ts'
import { buildSync } from 'esbuild'

test('the CommonJS personal worker can load either official ESM package independently', () => {
  // Inspect compiler metadata only. No SDK code is bundled or run.
  const official = ['@anthropic-ai/claude-agent-sdk', '@openai/codex-sdk']
  const result = buildSync({
    entryPoints: ['apps/runner/chat/node.ts'],
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    bundle: true,
    external: official,
    write: false,
    metafile: true,
  })
  const imports = Object.values(result.metafile.outputs)
    .flatMap((output) => output.imports)
    .filter((item) => official.includes(item.path))
  assert.deepEqual(imports.map((item) => item.path).sort(), official)
  assert.ok(imports.every((item) => item.external && item.kind === 'dynamic-import'))
})

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'vo-worker-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const home = join(root, 'user')
  const data = join(home, 'VibeOne-personal-v1')
  const state = join(data, 'quick-state')
  const workspace = join(data, 'quick-projects', 'VO')
  for (const dir of [state, join(workspace, '.git')])
    mkdirSync(dir, { recursive: true, mode: 0o700 })
  const start = {
    type: 'start',
    project: 'VO',
    worker: randomBytes(32).toString('hex'),
    workspace,
    state,
    codex: true,
  }
  return { home, root, data, start }
}

test('only explicit desktop grants enable a local profile and only for the chosen project', (t) => {
  const { start, home, data } = fixture(t)
  const cfg = personalSettings(start, home)
  assert.equal(cfg.origin, 'http://127.0.0.1:4331')
  assert.equal(cfg.instance, 'personal-desktop')
  assert.equal(cfg.edit, false)
  assert.equal(cfg.interactive, false)
  assert.deepEqual(cfg.keys, {})
  assert.deepEqual(enginesFor(cfg), ['codex'])
  const claudeKey = randomBytes(32).toString('hex')
  assert.deepEqual(enginesFor(personalSettings({ ...start, claudeKey }, home)), ['codex', 'claude'])
  const project = 'P' + 'b'.repeat(32)
  const workspace = join(data, 'quick-projects', project)
  mkdirSync(workspace, { mode: 0o700 })
  const second = personalSettings({ ...start, project, workspace, codex: false, claudeKey }, home)
  assert.deepEqual(enginesFor(second), ['claude'])
  assert.equal(second.project, project)
  for (const change of [
    { type: 'stop' },
    { project: 'other' },
    { project: 'P' + 'A'.repeat(32) },
    { worker: 'A'.repeat(64) },
    { codex: false },
    { codex: 1 },
    { claudeKey: start.worker },
    { claudeKey: 'short' },
    { origin: 'https://example.invalid' },
    { OPENAI_API_KEY: claudeKey },
    { edit: true },
  ])
    assert.throws(() => personalSettings({ ...start, ...change }, home), /invalid/)
  assert.deepEqual(readdirSync(start.state), [])
  // No environment flag can authorize profile authentication for a server node.
  assert.throws(() =>
    settings({
      CHAT_ORIGIN: cfg.origin,
      CHAT_PROJECT: start.project,
      CHAT_INSTANCE: cfg.instance,
      CHAT_NODE: start.worker,
      CHAT_WORKSPACE: start.workspace,
      CHAT_STATE: start.state,
      CHAT_PERSONAL: '1',
    }),
  )
})

test('personal workspace and private state cannot alias or cover home, credentials or another project', (t) => {
  const { start, home, data, root } = fixture(t)
  const external = join(root, 'reviewed')
  mkdirSync(external)
  const git = join(external, '.git')
  const link = join(root, 'link')
  symlinkSync(start.workspace, link)
  for (const workspace of [
    root,
    home,
    data,
    join(data, 'quick-projects'),
    start.state,
    external,
    link,
    start.workspace + '/..',
    'relative',
    '/',
  ]) {
    assert.throws(() => personalSettings({ ...start, workspace }, home), /workspace/)
  }
  for (const state of [home, root, start.workspace, external, link]) {
    assert.throws(() => personalSettings({ ...start, state }, home), /workspace/)
  }
  mkdirSync(git)
  const cfg = personalSettings({ ...start, workspace: external }, home)
  assert.equal(cfg.workspace, external)
  writeFileSync(join(external, '.env'), 'synthetic')
  assert.throws(() => personalSettings({ ...start, workspace: external }, home), /workspace/)
  chmodSync(start.state, 0o755)
  assert.throws(() => personalSettings(start, home), /workspace/)
})
