import assert from 'node:assert/strict'
import { test } from 'node:test'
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
