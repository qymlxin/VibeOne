import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { stageSdk } from './stage.mjs'
import { tree } from './integrity.mjs'

// Desktop PRs intentionally install only the web workspace at the repo root.
// Exercise the complete staging path without a network, CLI or provider account.
async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'vo-stage-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const put = async (path, value) => {
    const file = join(root, path)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, value)
  }
  const packages = {}
  const version = '1.0.0'
  const sdk = async (name, entry, license) => {
    const folder = 'node_modules/' + name
    packages[folder] = {
      version,
      resolved: 'https://registry.npmjs.org/' + name + '/-/' + name.split('/')[1] + '-1.0.0.tgz',
      integrity: 'sha512-' + Buffer.alloc(64).toString('base64'),
    }
    await put(folder + '/package.json', JSON.stringify({ name, version }))
    await put(folder + '/' + entry, 'export const original = true')
    await put(folder + '/' + license, 'fixture license')
  }
  await sdk('@openai/codex-sdk', 'dist/index.js', 'LICENSE')
  await sdk('@anthropic-ai/claude-agent-sdk', 'sdk.mjs', 'LICENSE.md')
  await put('node_modules/zod/LICENSE', 'validator license')
  await put('node_modules/@openai/codex/cli.js', 'must not ship')
  await put('node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64/claude', 'must not ship')
  await put('package-lock.json', JSON.stringify({ packages }))
  await put('clients/desktop/quick/detect.mjs', 'export const command = 1')
  const source = 'apps/runner/personal/worker.ts'
  const worker = [
    "import { command } from '../../../clients/desktop/quick/detect.mjs'",
    "if (command) void import('@openai/codex-sdk')",
    "if (command) void import('@anthropic-ai/claude-agent-sdk')",
  ].join('\n')
  await put(source, worker)
  const resource = join(root, 'personal')
  await mkdir(resource)
  return { root, resource, put, source, worker }
}

test('staging copies the locked SDK distributions byte for byte and preserves lazy imports', async (t) => {
  const { root, resource } = await fixture(t)
  const book = await stageSdk(resource, root)
  const runner = join(resource, 'runner')
  assert.deepEqual((await readdir(resource)).sort(), ['empty-repository', 'runner'])
  assert.equal(await readFile(join(runner, 'zod-LICENSE.txt'), 'utf8'), 'validator license')
  assert.deepEqual(Object.keys(book).sort(), ['base', 'scratch'])
  assert.deepEqual(await tree(runner), book.base)
  assert.deepEqual(await tree(join(resource, 'empty-repository')), book.scratch)
  const worker = await readFile(join(runner, 'worker.cjs'), 'utf8')
  for (const name of ['@openai/codex-sdk', '@anthropic-ai/claude-agent-sdk']) {
    const path = join('node_modules', name)
    assert.deepEqual(await tree(join(runner, path)), await tree(join(root, path)))
    assert.ok(worker.includes('import("' + name + '")'))
  }
  assert.equal(Object.keys(book.base).length, 8)
})

test('worker accepts no SDK subpath, static SDK load or additional desktop input', async (t) => {
  for (const [extra, reason] of [
    ["import('@anthropic-ai/claude-agent-sdk/bridge')", /external/],
    ["import '@openai/codex-sdk'", /external/],
    ["import '../../../clients/desktop/quick/extra.mjs'", /worker input/],
  ]) {
    const { root, resource, source, worker, put } = await fixture(t)
    await put('clients/desktop/quick/extra.mjs', 'export default false')
    await put(source, worker + '\n' + extra)
    await assert.rejects(stageSdk(resource, root), reason)
  }
})

test('rejects a non-registry lock or changed installed SDK before publishing', async (t) => {
  const { root, resource, put } = await fixture(t)
  const lock = JSON.parse(await readFile(join(root, 'package-lock.json')))
  const spec = lock.packages['node_modules/@openai/codex-sdk']
  const url = spec.resolved
  spec.resolved = 'file:../unreviewed.tgz'
  await put('package-lock.json', JSON.stringify(lock))
  await assert.rejects(stageSdk(resource, root), /SDK installation/)
  spec.resolved = url
  await put('package-lock.json', JSON.stringify(lock))
  await put(
    'node_modules/@openai/codex-sdk/package.json',
    '{"name":"@openai/codex-sdk","version":"1.0.1"}',
  )
  await assert.rejects(stageSdk(resource, root), /SDK installation/)
})
