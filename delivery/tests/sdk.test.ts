import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, symlinkSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Codex, type ThreadEvent } from '@openai/codex-sdk'
import { query, type SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import {
  claudeOptions,
  codexOptions,
  configured,
  execute,
  insideCheckout,
  InvalidOutput,
  MissingKey,
  readClaude,
  readCodex,
} from '../apps/runner/sdk.ts'
import { type Progress, outputSchema } from '../packages/contracts/runner.ts'
import { sampleScreen, sampleDesign } from './fixtures.ts'
import { roles, type WorkOrder } from '../packages/contracts/model.ts'

async function* stream<T>(...items: T[]) {
  yield* items
}
const ctx = {
  key: 'sdk-test-placeholder',
  role: 'reviewer' as const,
  cwd: '/checkout',
  home: '/isolated',
  controller: new AbortController(),
}
test('official SDK surfaces load, engine controls are scoped and missing keys fail before execution', async () => {
  const codex = codexOptions(ctx)
  const claude = claudeOptions(ctx)
  assert.equal(typeof new Codex(codex.client).startThread(codex.thread).runStreamed, 'function')
  assert.equal(typeof query, 'function')
  assert.equal(codex.thread.sandboxMode, 'read-only')
  assert.equal(codex.thread.networkAccessEnabled, false)
  assert.equal(codexOptions({ ...ctx, role: 'developer' }).thread.sandboxMode, 'workspace-write')
  assert.equal(claude.permissionMode, 'dontAsk')
  assert.deepEqual(claude.settingSources, [])
  assert.deepEqual(claude.tools, ['Read', 'Glob', 'Grep'])
  assert.deepEqual(claudeOptions({ ...ctx, role: 'frontend' }).tools, [
    'Read',
    'Glob',
    'Grep',
    'Edit',
    'Write',
  ])
  assert.equal(claude.env?.VIBEONE_RUNNER_TOKEN, undefined)
  assert.equal(codex.client.env?.ANTHROPIC_API_KEY, undefined)
  assert.equal(claude.env?.OPENAI_API_KEY, undefined)
  assert.deepEqual(configured({ codex: '   ', claude: 'key' }), ['claude'])
  for (const engine of ['codex', 'claude'] as const) {
    const job: WorkOrder = {
      engine,
      id: 'one',
      project: 'VO',
      role: 'architect',
      lease: 'unused',
      requirement: 'VO-1',
      prompt: 'unused',
    }
    await assert.rejects(
      execute(job, { ...ctx, key: '' }, () => {}),
      MissingKey,
    )
    const controller = new AbortController()
    controller.abort()
    await assert.rejects(
      execute(job, { ...ctx, controller }, () => {}),
      { name: 'AbortError' },
    )
  }
  for (const role of roles)
    assert.deepEqual(Object.keys(outputSchema(role).properties), outputSchema(role).required)
})
test('only structured final SDK messages become artifacts', async () => {
  const progress: Progress[] = []
  const push = (s: Progress) => progress.push(s)
  const usage = {
    input_tokens: 12,
    output_tokens: 4,
    cached_input_tokens: 2,
    cache_write_input_tokens: 0,
    reasoning_output_tokens: 0,
  }
  const answer = {
    summary: 'two tasks',
    plan: [
      { title: '实现接口', role: 'backend', after: [] },
      { title: '回归', role: 'qa', after: [0] },
    ],
  }
  const done = { type: 'turn.completed' as const, usage }
  const event = (text: string): ThreadEvent => ({
    type: 'item.completed',
    item: { type: 'agent_message', id: 'msg', text },
  })
  const codex = await readCodex(
    stream<ThreadEvent>(
      { type: 'turn.started' },
      {
        type: 'item.started',
        item: {
          id: 'cmd',
          type: 'command_execution',
          command: 'PRIVATE',
          aggregated_output: 'SECRET',
          status: 'in_progress',
        },
      },
      event(JSON.stringify(answer)),
      done,
    ),
    'planner',
    push,
  )
  const msg = (structured_output: unknown) =>
    ({
      type: 'result',
      subtype: 'success',
      usage,
      structured_output,
      is_error: false,
    }) as unknown as SDKMessage
  const claude = await readClaude(stream(msg(answer)), 'planner', push)
  assert.deepEqual(codex, claude)
  assert.equal(codex.plan?.length, 2)
  const suggestion = {
    criterion: 1,
    title: '不可导出敏感数据',
    steps: ['下载 CSV', '核对手机号'],
    expected: '掩码显示',
  }
  const qa = { summary: '建议人工验证', cases: [suggestion] }
  const qaCodex = await readCodex(stream(event(JSON.stringify(qa)), done), 'qa', push)
  const qaClaude = await readClaude(stream(msg(qa)), 'qa', push)
  assert.deepEqual(qaCodex, qaClaude)
  assert.deepEqual(qaCodex.cases, [suggestion])
  for (const invalid of [
    { verdict: 'passed' },
    { criterion: -1 },
    { steps: [] },
    { script: 'hidden' },
  ]) {
    const modified = { ...qa, cases: [{ ...suggestion, ...invalid }] }
    await assert.rejects(readClaude(stream(msg(modified)), 'qa', push), InvalidOutput)
    await assert.rejects(
      readCodex(stream(event(JSON.stringify(modified)), done), 'qa', push),
      InvalidOutput,
    )
  }
  await assert.rejects(readClaude(stream(msg(qa)), 'reviewer', push), InvalidOutput)
  const ux = { summary: 'screens', design: { ...sampleDesign, screens: [sampleScreen] } }
  const uxCodex = await readCodex(stream(event(JSON.stringify(ux)), done), 'designer', push)
  const uxClaude = await readClaude(stream(msg(ux)), 'designer', push)
  assert.deepEqual(uxCodex, uxClaude)
  assert.deepEqual(uxCodex.design?.screens, [sampleScreen])
  await assert.rejects(readClaude(stream(msg(ux)), 'architect', push), InvalidOutput)
  await assert.rejects(
    readClaude(
      stream(msg({ ...ux, design: { ...ux.design, verification: 'pass' } })),
      'designer',
      push,
    ),
    InvalidOutput,
  )
  await assert.rejects(
    readCodex(
      stream(event(JSON.stringify({ ...ux, design: sampleDesign })), done),
      'designer',
      push,
    ),
    InvalidOutput,
  )
  assert.equal(JSON.stringify(progress).includes('PRIVATE'), false)
  await assert.rejects(
    readClaude(stream(msg({ summary: 'invalid' })), 'planner', push),
    InvalidOutput,
  )
  await assert.rejects(readCodex(stream(event('incomplete')), 'developer', push), InvalidOutput)
  await assert.rejects(
    readCodex(stream<ThreadEvent>(event('raw'), done), 'reviewer', push),
    InvalidOutput,
  )
  await assert.rejects(
    readCodex(
      stream<ThreadEvent>({ type: 'error', message: 'private message' }),
      'developer',
      push,
    ),
    /codex_failed/,
  )
})
test('file permission hook rejects escapes and private files', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sdk-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  symlinkSync(tmpdir(), join(dir, 'link'), 'dir')
  for (const path of [
    '../private',
    'link/note',
    '.git/config',
    '.env',
    '.env.local',
    'sub/secret.PEM',
    'sub/.kube/config',
    '.aws/credentials',
    'src/private.key',
    '.codex/config.toml',
  ])
    assert.equal(insideCheckout(dir, path), false)
  assert.equal(insideCheckout(dir, 'src/new.ts'), true)
})
test('platform has no alternate coding transports or direct executable overrides', () => {
  for (const lock of ['package-lock.json', 'prototype/delivery/package-lock.json'])
    assert.doesNotMatch(
      readFileSync(lock, 'utf8'),
      /agentclientprotocol|codex-acp|claude-agent-acp/i,
    )
  const adapters = new Map([
    ['apps/runner/sdk.ts', ['@openai/codex-sdk', '@anthropic-ai/claude-agent-sdk']],
  ])
  for (const dir of [
    'apps',
    'packages/contracts',
    'packages/plugin-sdk/src',
    'examples',
    'scripts',
  ]) {
    for (const file of readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter(
      (f) =>
        /\.[cm]?[jt]sx?$/.test(f) &&
        !f.split(/[/\\]/).some((part) => ['node_modules', 'dist'].includes(part)),
    )) {
      const source = readFileSync(join(dir, file), 'utf8')
      assert.doesNotMatch(
        source,
        /codexPathOverride|pathToClaudeCodeExecutable|bypassPermissions|allowDangerouslySkipPermissions|@agentclientprotocol|\.codex\/sessions|CLAUDE_CODE_OAUTH_TOKEN|\bextraArgs\b|api\.(openai|anthropic)\.com/,
        file,
      )
      const path = join(dir, file).replaceAll('\\', '/')
      const ids = source.matchAll(
        /(?:\bfrom\s*|\b(?:import|require)\s*\(?\s*)['"](@openai\/codex-sdk|@anthropic-ai\/claude-agent-sdk)['"]/g,
      )
      const imported = [...new Set(Array.from(ids, (match) => match[1]))].sort()
      assert.deepEqual(imported, [...(adapters.get(path) ?? [])].sort(), path)
      adapters.delete(path)
    }
  }
  assert.equal(adapters.size, 0, 'Missing official SDK adapter')
})
