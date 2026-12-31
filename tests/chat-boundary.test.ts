import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { allowedPath } from '../apps/runner/chat/settings.ts'

test('agent file access rejects escapes, links and credential locations', (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'vo-allow-')))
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
    '.claude/settings.json',
  ])
    assert.equal(allowedPath(dir, path), false, path)
  assert.equal(allowedPath(dir, 'src/new.ts'), true)
})

function* sources(dir: string): Generator<string> {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    if (['dist', 'node_modules', 'target'].includes(item.name)) continue
    const file = dir + '/' + item.name
    if (item.isDirectory()) yield* sources(file)
    else if (item.isFile() && /\.[cm]?[jt]sx?$/.test(file) && !file.includes('.test.')) yield file
  }
}

test('only the two reviewed agent adapters may import a coding SDK', () => {
  for (const lock of ['package-lock.json', 'clients/desktop/package-lock.json'])
    assert.doesNotMatch(
      readFileSync(lock, 'utf8'),
      /agentclientprotocol|codex-acp|claude-agent-acp/i,
    )
  const adapters = new Map([
    ['apps/runner/chat/codex.ts', '@openai/codex-sdk'],
    ['apps/runner/chat/claude.ts', '@anthropic-ai/claude-agent-sdk'],
  ])
  for (const dir of [
    'apps/runner',
    'apps/web',
    'packages/plugin-sdk/src',
    'examples/chat-plugins',
    'clients/desktop',
  ]) {
    for (const path of sources(dir)) {
      const source = readFileSync(path, 'utf8')
      // Executable selection belongs only to the reviewed SDK adapters.
      if (path !== 'apps/runner/chat/codex.ts')
        assert.doesNotMatch(source, /codexPathOverride/, path)
      if (path !== 'apps/runner/chat/claude.ts')
        assert.doesNotMatch(source, /pathToClaudeCodeExecutable/, path)
      assert.doesNotMatch(
        source,
        /bypassPermissions|allowDangerouslySkipPermissions|@agentclientprotocol|\.codex\/sessions|CLAUDE_CODE_OAUTH_TOKEN|\bextraArgs\b|api\.(openai|anthropic)\.com/,
        path,
      )
      const ids = source.matchAll(
        /(?:\bfrom\s*|\b(?:import|require)\s*\(?\s*)['"](@openai\/codex-sdk|@anthropic-ai\/claude-agent-sdk)['"]/g,
      )
      const found = [...new Set(Array.from(ids, (m) => m[1]))]
      assert.deepEqual(found, adapters.has(path) ? [adapters.get(path)] : [], path)
      adapters.delete(path)
    }
  }
  assert.equal(adapters.size, 0, 'Missing official SDK adapter')
})
