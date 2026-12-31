import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtemp,
  mkdir,
  writeFile,
  link,
  symlink,
  realpath,
  chmod,
  rm,
  unlink,
} from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { tree, runnerInventory } from './integrity.mjs'

async function dir(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'vo-sdk-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

test('a component cannot gain files, links or changed executable bits', async (t) => {
  const root = await dir(t),
    pkg = join(root, 'sdk'),
    file = join(pkg, 'cli')
  await mkdir(pkg)
  await writeFile(file, Buffer.alloc(512 * 1024, 7), { mode: 0o755 })
  const expected = await tree(pkg)
  assert.deepEqual(await tree(pkg, expected), expected)
  const extra = join(pkg, 'extra')
  await writeFile(extra, 'unexpected')
  await assert.rejects(tree(pkg, expected))
  await unlink(extra)
  await chmod(file, 0o644)
  await assert.rejects(tree(pkg, expected))
  await chmod(file, 0o755)
  await writeFile(file, Buffer.alloc(512 * 1024, 8))
  await assert.rejects(tree(pkg, expected))
  await writeFile(file, Buffer.alloc(512 * 1024, 7))
  await link(file, join(root, 'other'))
  await assert.rejects(tree(pkg, expected))
  await unlink(file)
  await symlink(join(root, 'other'), file)
  await assert.rejects(tree(pkg, expected))
  await unlink(file)
  await assert.rejects(tree(pkg, expected))
})
test('the runner contains both JavaScript SDKs without nested packages or executables', async (t) => {
  const root = await dir(t)
  const openai = join(root, 'node_modules/@openai/codex-sdk')
  const anthropic = join(root, 'node_modules/@anthropic-ai/claude-agent-sdk')
  await mkdir(join(openai, 'dist'), { recursive: true })
  await mkdir(anthropic, { recursive: true })
  for (const path of [
    join(root, 'worker.cjs'),
    join(root, 'zod-LICENSE.txt'),
    join(openai, 'package.json'),
    join(openai, 'LICENSE'),
    join(openai, 'dist/index.js'),
    join(anthropic, 'package.json'),
    join(anthropic, 'LICENSE.md'),
    join(anthropic, 'sdk.mjs'),
  ])
    await writeFile(path, 'fixture')
  const inventory = await runnerInventory(root)
  assert.deepEqual(inventory, await tree(root))
  await assert.rejects(tree(root, inventory, AbortSignal.abort()))
  for (const extra of [
    'node_modules/@openai/codex/bin/codex.js',
    'node_modules/@openai/codex-darwin-arm64/vendor/bin/codex',
    'node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64/claude',
    'node_modules/@anthropic-ai/claude-agent-sdk/node_modules/npm/bin/npm-cli.js',
    'node_modules/@anthropic-ai/claude-agent-sdk/claude',
    'node_modules/@anthropic-ai/claude-agent-sdk/cli.js',
    'node_modules/npm/bin/npm-cli.js',
  ]) {
    const file = join(root, extra)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, 'a different runtime')
    await assert.rejects(runnerInventory(root), /sdk/)
    await unlink(file)
  }
  const sdk = join(anthropic, 'sdk.mjs')
  await chmod(sdk, 0o755)
  await assert.rejects(runnerInventory(root), /sdk/)
  await unlink(sdk)
  await assert.rejects(runnerInventory(root), /sdk/)
})
