import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate as tick } from 'node:timers/promises'
import test from 'node:test'
import { checkoutScope } from './checkout.mjs'
import { detector } from './detect.mjs'
import { supervisor } from './supervisor.mjs'

async function fixture(t) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'worker ')))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const resource = join(home, 'package')
  const file = join(resource, 'worker.cjs')
  const workspace = join(home, 'tree')
  const data = join(home, 'VibeOne-personal-v1')
  mkdirSync(resource)
  writeFileSync(file, 'synthetic')
  mkdirSync(data, { mode: 0o700 })
  mkdirSync(join(workspace, '.git'), { recursive: true })
  const bin = join(home, '.local/bin')
  mkdirSync(bin, { recursive: true })
  for (const name of ['codex', 'claude']) writeFileSync(join(bin, name), 'fixture', { mode: 0o700 })
  const commands = await detector(home, '', [])()
  const view = { project: 'VO', workspace, codex: true }
  const input = { ...view, executables: { codex: commands.codex } }
  const state = {
    view,
    commands,
    order: [],
    changed: 0,
    fatal: 0,
    payloads: [],
    worker: 'e'.repeat(64),
    file,
    data,
    home,
    resource,
  }
  const host = {
    alive: () => !state.offline,
    async enable(project, engines) {
      state.order.push('enable')
      state.granted = { project, engines }
      if (state.rejected) throw Error(state.rejected)
      return state.worker
    },
    async disable() {
      state.order.push('disable')
      if (state.disableFails) throw Error('blocked')
    },
  }
  const utility = {
    fork(path, args, options) {
      state.order.push('fork')
      state.spawn = { path, args, options }
      const child = Object.assign(new EventEmitter(), {
        postMessage(message) {
          state.order.push(message.type)
          state.payloads.push(message)
          if (message.type === 'start') {
            if (!state.hung)
              queueMicrotask(() => child.emit('message', state.reply ?? { type: 'ready' }))
          } else if (!state.hung) {
            child.emit('message', { type: 'stopped' })
            queueMicrotask(() => child.emit('exit', 0))
          }
        },
        kill() {
          state.order.push('kill')
          child.emit('exit', 1)
        },
      })
      state.child = child
      if (!state.delaySpawn) queueMicrotask(() => child.emit('spawn'))
      return child
    },
  }
  const agents = supervisor({
    host,
    home,
    data,
    resource,
    utility,
    resolveWorker: async (args) => {
      state.bundle = args
      return state.file
    },
    changed: () => state.changed++,
    fatal: () => state.fatal++,
    timeout: 50,
  })
  return { state, agents, input }
}

test('one active project, one launch envelope, no inherited environment or secrets in status', async (t) => {
  const { state, agents, input } = await fixture(t)
  const claudeKey = 'sk-ant-api03-' + 'f'.repeat(48)
  await agents.start({ ...input, claudeKey, executables: state.commands })
  assert.deepEqual(state.spawn, {
    path: state.file,
    args: [],
    options: {
      env: { HOME: state.home, PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8' },
      cwd: state.resource,
      execArgv: [],
      stdio: 'ignore',
      serviceName: 'VibeOne personal worker',
    },
  })
  assert.deepEqual(state.granted, { project: 'VO', engines: ['codex', 'claude'] })
  assert.deepEqual(state.bundle, { data: state.data, resource: state.resource, claude: true })
  const root = join(state.data, 'quick-state')
  assert.equal(lstatSync(root).mode & 0o777, 0o700)
  assert.deepEqual(state.payloads, [
    {
      ...input,
      executables: state.commands,
      type: 'start',
      worker: state.worker,
      state: root,
      claudeKey,
    },
  ])
  assert.deepEqual(agents.status(), { ...state.view, claude: true })
  await assert.rejects(agents.start(input), { message: 'busy' })
  await Promise.all([agents.stop(), agents.stop()])
  assert.equal(agents.status(), null)
  assert.deepEqual(state.order, ['enable', 'fork', 'start', 'disable', 'stop'])
  await agents.start(input)
  assert.equal('claudeKey' in state.payloads[2], false)
  assert.deepEqual(agents.status(), { ...state.view, claude: false })
  await agents.stop()
  assert.equal(state.changed, 0)
})

test('a stale confirmation, noncanonical path or missing SDK worker cannot silently start another engine', async (t) => {
  const { state, agents, input } = await fixture(t)
  const link = join(state.home, 'linked')
  symlinkSync(input.workspace, link)
  for (const changes of [
    { project: 'team' },
    { codex: false },
    { claudeKey: 'bad key' },
    { claudeKey: 'x'.repeat(64) },
    { claudeKey: 'sk-ant-oat01-' + 'x'.repeat(64) },
    { claudeKey: 'sk-ant-api12-' + 'x'.repeat(16) },
    { claudeKey: 'sk-ant-api12-' + 'x'.repeat(4096) },
    { claudeKey: 'sk-ant-api12-' + 'x'.repeat(48) + '\n' },
    { origin: 'http://other.invalid' },
    { workspace: link },
    { workspace: state.home },
    { workspace: state.data },
    { workspace: state.resource },
  ])
    await assert.rejects(agents.start({ ...input, ...changes }), /invalid|project|workspace/)
  state.file = join(state.resource, 'missing.cjs')
  await assert.rejects(
    agents.start({
      ...input,
      executables: state.commands,
      claudeKey: 'sk-ant-api03-' + 'x'.repeat(56),
    }),
    {
      message: 'sdk',
    },
  )
  assert.deepEqual(state.order, [])
  assert.equal(agents.status(), null)
  state.file = join(state.resource, 'worker.cjs')
  state.rejected = 'project'
  await assert.rejects(agents.start(input), { message: 'project' })
  assert.deepEqual(state.order, ['enable'])
})

test('stopping before a late grant or spawn withdraws authorization and sends no launch payload', async (t) => {
  const { state, agents, input } = await fixture(t)
  const grant = Promise.withResolvers()
  state.worker = grant.promise
  const active = agents.start(input)
  await tick()
  const stopping = agents.stop()
  grant.resolve('f'.repeat(64))
  await assert.rejects(active, { message: 'offline' })
  await stopping
  assert.deepEqual(state.order, ['enable', 'disable'])
  state.delaySpawn = true
  const queued = agents.start(input)
  await tick()
  const closing = agents.stop()
  state.child.emit('spawn')
  await assert.rejects(queued, { message: 'offline' })
  await closing
  assert.deepEqual(state.order, ['enable', 'disable', 'enable', 'fork', 'disable', 'kill'])
  assert.deepEqual(state.payloads, [])
})

test('errors, failed startup and unresponsive workers revoke grants and never trigger retries', async (t) => {
  for (const [reply, reason] of [
    [{ type: 'error', reason: 'workspace' }, 'workspace'],
    [{ type: 'error', reason: 'sensitive details' }, 'offline'],
    [{ type: 'ready', value: 'extra' }, 'offline'],
  ]) {
    const { state, agents, input } = await fixture(t)
    state.reply = reply
    await assert.rejects(agents.start(input), { message: reason })
    assert.equal(agents.status(), null)
    assert.deepEqual(state.order, ['enable', 'fork', 'start', 'disable', 'stop'])
  }
  const { state, agents, input } = await fixture(t)
  state.hung = true
  await assert.rejects(agents.start(input), { message: 'offline' })
  assert.deepEqual(state.order, ['enable', 'fork', 'start', 'disable', 'stop', 'kill'])
})

test('unexpected worker exits notify the panel and failed revocation terminates the connection', async (t) => {
  const { state, agents, input } = await fixture(t)
  await agents.start(input)
  state.child.emit('exit', 1)
  await tick()
  assert.equal(agents.status(), null)
  assert.equal(state.changed, 1)
  assert.deepEqual(state.order, ['enable', 'fork', 'start', 'disable'])
  state.disableFails = true
  await agents.start(input)
  await agents.stop()
  assert.equal(state.fatal, 1)
  assert.equal(agents.status(), null)
})

test('only the private worker envelope contains the verified checkout identity', async (t) => {
  const { state, agents, input } = await fixture(t)
  const writeScope = checkoutScope(input.workspace, state.data)
  assert.ok(writeScope)
  for (const fields of [
    { edit: true },
    { writeScope: true },
    { writeScope: null },
    { writeScope: { ...writeScope, foo: true } },
    { writeScope: { ...writeScope, git: writeScope.root } },
  ])
    await assert.rejects(agents.start({ ...input, ...fields }), /workspace|invalid/)
  const scratch = join(state.data, 'quick-projects', 'VO')
  const browser = join(state.home, 'VibeOne-local-v1', 'data')
  for (const workspace of [scratch, browser]) {
    mkdirSync(join(workspace, '.git'), { recursive: true })
    assert.equal(checkoutScope(workspace, state.data), null)
    await assert.rejects(agents.start({ ...input, workspace, writeScope }), /workspace/)
  }
  assert.deepEqual(state.order, [])
  await agents.start({ ...input, writeScope })
  assert.deepEqual(agents.status(), { ...state.view, claude: false, edit: true })
  assert.deepEqual(state.payloads[0].writeScope, writeScope)
  assert.deepEqual(state.granted, { project: 'VO', engines: ['codex'] })
  assert.ok(!JSON.stringify(state.spawn).includes(writeScope.git))
  await agents.stop()
  await agents.start(input)
  assert.equal(state.payloads[2].writeScope, undefined)
  assert.equal(agents.status().edit, undefined)
  await agents.stop()
})

test('a checkout swap while waiting for Rust revokes the grant before forking a worker', async (t) => {
  const { state, agents, input } = await fixture(t)
  const grant = Promise.withResolvers()
  state.worker = grant.promise
  const writeScope = checkoutScope(input.workspace, state.data)
  const starting = agents.start({ ...input, writeScope })
  await tick()
  assert.deepEqual(state.order, ['enable'])
  const git = join(input.workspace, '.git')
  renameSync(git, join(input.workspace, 'previous'))
  mkdirSync(git)
  grant.resolve('a'.repeat(64))
  await assert.rejects(starting, { message: 'workspace' })
  assert.deepEqual(state.order, ['enable', 'disable'])
  assert.equal(agents.status(), null)
  assert.deepEqual(state.payloads, [])
})

test('the launcher accepts only freshly selected commands and rechecks after Rust admission', async (t) => {
  const { state, agents, input } = await fixture(t)
  const { codex, claude } = state.commands
  for (const executables of [undefined, {}, { claude }, { codex, claude }, { codex: codex.path }])
    await assert.rejects(agents.start({ ...input, executables }), /sdk/)
  assert.deepEqual(state.order, [])
  const grant = Promise.withResolvers()
  state.worker = grant.promise
  const pending = agents.start(input)
  await tick()
  renameSync(codex.path, codex.path + '.old')
  writeFileSync(codex.path, 'replacement', { mode: 0o700 })
  grant.resolve('a'.repeat(64))
  await assert.rejects(pending, /sdk/)
  assert.deepEqual(state.order, ['enable', 'disable'])
  assert.equal(agents.status(), null)
})
