import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (path) => readFileSync(path, 'utf8')

test('delivery tools are optional and keep their own installation root', () => {
  const { workspaces, scripts } = JSON.parse(read('package.json'))
  assert.deepEqual(workspaces, ['apps/runner', 'apps/web', 'packages/plugin-sdk'])
  assert.ok(
    !Object.keys(JSON.parse(read('package-lock.json')).packages).some(
      (path) => path.startsWith('delivery/') || path.includes('/@vibeone/server'),
    ),
  )
  for (const [name, command] of Object.entries(scripts)) {
    if (name.startsWith('delivery:')) assert.match(command, /^npm --prefix delivery /)
    else assert.doesNotMatch(command, /\bdelivery\b/)
  }
  for (const path of [
    'scripts/chat-start.sh',
    'scripts/chat-package.mjs',
    'clients/desktop/quick/package.mjs',
    'apps/web/chat/build.mjs',
  ]) {
    assert.doesNotMatch(read(path), /(?:^|['" /])delivery\//m)
  }
  assert.doesNotMatch(read('deploy/chat/Dockerfile.dockerignore'), /^!delivery/m)
})

test('the optional toolset includes the workflow, Go service, adapters and deployment checks', () => {
  const manifest = JSON.parse(read('delivery/package.json'))
  for (const name of [
    'demo',
    'demo:cluster',
    'check',
    'worker',
    'deployer',
    'runtime',
    'test:ui',
    'verify:cluster',
  ]) {
    assert.ok(manifest.scripts[name], name)
  }
  const runner = read('delivery/apps/runner/sdk.ts')
  assert.match(runner, /from '@openai\/codex-sdk'/)
  assert.match(runner, /from '@anthropic-ai\/claude-agent-sdk'/)
  assert.doesNotMatch(
    runner,
    /bypassPermissions|CLAUDE_CODE_OAUTH_TOKEN|api\.(?:openai|anthropic)\.com|codexPathOverride|pathToClaudeCodeExecutable/,
  )
  assert.doesNotMatch(
    read('delivery/package-lock.json'),
    /agentclientprotocol|codex-acp|claude-agent-acp/i,
  )
  for (const name of [
    'workflow',
    'connections',
    'operations',
    'runtimes',
    'integration',
    'kubernetes',
    'cluster-deploy',
  ]) {
    for (const locale of ['', '.zh-CN'])
      assert.ok(read('delivery/docs/guides/' + name + locale + '.md').length > 100)
  }
})
