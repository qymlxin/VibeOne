import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { verifyImageLayout } from '../distribution/image.mjs'

async function fixture(t) {
  const volume = await mkdtemp(join(tmpdir(), 'vo volume '))
  t.after(() => rm(volume, { recursive: true, force: true }))
  await mkdir(join(volume, '.fseventsd'))
  const link = join(volume, 'Applications')
  await symlink('/Applications', link)
  const app = join(volume, 'VibeOne.app')
  const personal = join(app, 'Contents/Resources/personal')
  const runner = join(personal, 'runner')
  await mkdir(join(personal, 'empty-repository'), { recursive: true })
  const put = async (path) => {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, 'fixture')
  }
  const host = join(personal, 'vibeone-local')
  await put(host)
  await chmod(host, 0o755)
  await put(join(personal, 'web/index.html'))
  for (const name of [
    'worker.cjs',
    'zod-LICENSE.txt',
    'node_modules/@openai/codex-sdk/dist/index.js',
    'node_modules/@openai/codex-sdk/package.json',
    'node_modules/@openai/codex-sdk/LICENSE',
    'node_modules/@anthropic-ai/claude-agent-sdk/package.json',
    'node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs',
    'node_modules/@anthropic-ai/claude-agent-sdk/LICENSE.md',
  ])
    await put(join(runner, name))
  return { volume, link, personal, runner, put }
}

test('the disk image exposes only VibeOne.app and the actual Applications link', async (t) => {
  const { volume, link } = await fixture(t)
  await verifyImageLayout(volume)
  for (const name of ['VibeOne Connect', 'VibeOne Personal', 'extra.command']) {
    const extra = join(volume, name)
    await mkdir(extra)
    await assert.rejects(verifyImageLayout(volume))
    await rm(extra, { recursive: true })
  }
  await unlink(link)
  await symlink('/tmp', link)
  await assert.rejects(verifyImageLayout(volume))
})

test('the mounted app rejects an old installer and either platform runtime', async (t) => {
  const { volume, personal, runner, put } = await fixture(t)
  const optional = join(personal, 'optional')
  await mkdir(optional)
  await assert.rejects(verifyImageLayout(volume))
  await rm(optional, { recursive: true })
  for (const path of [
    '@openai/codex-darwin-arm64/bin/codex',
    '@anthropic-ai/claude-agent-sdk-darwin-arm64/claude',
  ]) {
    const file = join(runner, 'node_modules', path)
    await put(file)
    await assert.rejects(verifyImageLayout(volume), /sdk/)
    await unlink(file)
  }
})
