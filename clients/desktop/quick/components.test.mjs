import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import {
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { componentState, installComponent, removeComponent, resolveWorker } from './components.mjs'
import { tree } from './integrity.mjs'

async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'vo-quick-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const data = join(root, 'data'),
    resource = join(root, 'personal')
  const optional = join(resource, 'optional'),
    manifest = join(optional, 'manifest'),
    runner = join(resource, 'runner')
  for (const dir of [
    data,
    manifest,
    join(runner, 'node_modules', '@openai'),
    join(optional, 'npm', 'bin'),
  ])
    await mkdir(dir, { recursive: true, mode: 0o700 })
  await writeFile(join(data, 'project.keep'), 'project')
  await writeFile(join(optional, 'npm', 'bin', 'npm-cli.js'), 'synthetic')
  await writeFile(join(runner, 'worker.cjs'), 'synthetic')
  await writeFile(join(runner, 'node_modules', '@openai', 'fixture'), 'packaged')
  for (const name of ['package.json', 'package-lock.json', '.vibeone-claude'])
    await writeFile(join(manifest, name), '')
  const base = await tree(runner)
  const book = {
    base,
    optional: await tree(optional),
    complete: { ...base, ...(await tree(manifest)), 'node_modules/extra': base['worker.cjs'] },
  }
  const control = new AbortController()
  let launched = 0,
    mode = 'ok'
  const utility = {
    fork(program, args, options) {
      launched++
      const { env, cwd } = options
      assert.equal(program, join(optional, 'npm', 'bin', 'npm-cli.js'))
      for (const arg of [
        'ci',
        '--ignore-scripts',
        '--no-bin-links',
        '--no-audit',
        '--registry=https://registry.npmjs.org/',
      ])
        assert.ok(args.includes(arg))
      assert.ok(env.HOME.startsWith(data + '/'))
      for (const name of [
        'NODE_OPTIONS',
        'CHAT_ORIGIN',
        'ANTHROPIC_API_KEY',
        'OPENAI_API_KEY',
        'NPM_TOKEN',
        'HTTP_PROXY',
      ])
        assert.ok(!(name in env))
      assert.equal(options.stdio, 'ignore')
      const process = new EventEmitter()
      process.kill = () => process.emit('exit', 1)
      setImmediate(async () => {
        process.emit('spawn')
        if (mode === 'cancel') return control.abort()
        await mkdir(join(cwd, 'node_modules'))
        await writeFile(
          join(cwd, 'node_modules', 'extra'),
          mode === 'ok' ? 'synthetic' : 'corrupted',
        )
        process.emit('exit', 0)
      })
      return process
    },
  }
  return {
    data,
    resource,
    runner,
    optional,
    live: join(data, 'quick-claude-v1'),
    launched: () => launched,
    state: () => componentState(data, book),
    start: (claude = true) => resolveWorker({ data, resource, claude }, book),
    install: (action = 'ok') => {
      mode = action
      return installComponent({ data, resource, utility, signal: control.signal }, book)
    },
  }
}

test('only an explicit install stages a private kit and removing it preserves projects and Codex', async (t) => {
  const f = await fixture(t)
  assert.equal(await f.state(), 'missing')
  assert.equal(await f.start(false), join(f.runner, 'worker.cjs'))
  await assert.rejects(f.start())
  assert.equal(f.launched(), 0)
  await f.install()
  assert.equal(f.launched(), 1)
  assert.equal(await f.state(), 'ready')
  assert.equal(await f.start(), join(f.live, 'worker.cjs'))
  await assert.rejects(f.install('corrupt'))
  assert.equal(await f.state(), 'ready')
  await writeFile(join(f.live, 'worker.cjs'), 'corrupted')
  assert.equal(await f.state(), 'repair')
  await assert.rejects(f.start())
  await f.install()
  assert.equal(await f.state(), 'ready')
  await removeComponent(f.data)
  assert.deepEqual(await readdir(f.data), ['project.keep'])
  assert.equal(await f.start(false), join(f.runner, 'worker.cjs'))
})

test('cancellation or changed installer assets cannot leave a usable installation', async (t) => {
  const f = await fixture(t)
  await assert.rejects(f.install('cancel'))
  assert.deepEqual(await readdir(f.data), ['project.keep'])
  const next = await fixture(t)
  await writeFile(join(next.optional, 'manifest', 'package.json'), 'changed')
  await assert.rejects(next.install())
  assert.equal(next.launched(), 0)
  await writeFile(join(next.runner, 'node_modules', '@openai', 'fixture'), 'changed')
  await assert.rejects(next.start(false))
})

test('an unknown or linked path is never replaced, removed or run', async (t) => {
  const f = await fixture(t)
  await mkdir(f.live, { mode: 0o700 })
  await writeFile(join(f.live, 'other'), 'keep')
  await assert.rejects(f.install())
  await assert.rejects(removeComponent(f.data))
  assert.equal(await readFile(join(f.live, 'other'), 'utf8'), 'keep')
  const g = await fixture(t)
  await symlink(f.live, g.live)
  await assert.rejects(g.install())
  await assert.rejects(g.start())
  await assert.rejects(removeComponent(g.data))
  assert.equal(g.launched(), 0)
})
