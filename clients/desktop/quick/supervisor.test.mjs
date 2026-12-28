import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate as tick } from 'node:timers/promises'
import test from 'node:test'
import { supervisor } from './supervisor.mjs'

function fixture(t) {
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
  const input = { project: 'VO', workspace, codex: true }
  const state = {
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
  const { state, agents, input } = fixture(t)
  const claudeKey = 'sk-ant-api03-' + 'f'.repeat(48)
  await agents.start({ ...input, claudeKey })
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
    { ...input, type: 'start', worker: state.worker, state: root, claudeKey },
  ])
  assert.deepEqual(agents.status(), { ...input, claude: true })
  await assert.rejects(agents.start(input), { message: 'busy' })
  await Promise.all([agents.stop(), agents.stop()])
  assert.equal(agents.status(), null)
  assert.deepEqual(state.order, ['enable', 'fork', 'start', 'disable', 'stop'])
  await agents.start(input)
  assert.equal('claudeKey' in state.payloads[2], false)
  assert.deepEqual(agents.status(), { ...input, claude: false })
  await agents.stop()
  assert.equal(state.changed, 0)
})

test('a stale confirmation, noncanonical path or missing optional SDK cannot silently start another engine', async (t) => {
  const { state, agents, input } = fixture(t)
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
  await assert.rejects(agents.start({ ...input, claudeKey: 'sk-ant-api03-' + 'x'.repeat(56) }), {
    message: 'sdk',
  })
  assert.deepEqual(state.order, [])
  assert.equal(agents.status(), null)
  state.file = join(state.resource, 'worker.cjs')
  state.rejected = 'project'
  await assert.rejects(agents.start(input), { message: 'project' })
  assert.deepEqual(state.order, ['enable'])
})

test('stopping before a late grant or spawn withdraws authorization and sends no launch payload', async (t) => {
  const { state, agents, input } = fixture(t)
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
    const { state, agents, input } = fixture(t)
    state.reply = reply
    await assert.rejects(agents.start(input), { message: reason })
    assert.equal(agents.status(), null)
    assert.deepEqual(state.order, ['enable', 'fork', 'start', 'disable', 'stop'])
  }
  const { state, agents, input } = fixture(t)
  state.hung = true
  await assert.rejects(agents.start(input), { message: 'offline' })
  assert.deepEqual(state.order, ['enable', 'fork', 'start', 'disable', 'stop', 'kill'])
})

test('unexpected worker exits notify the panel and failed revocation terminates the connection', async (t) => {
  const { state, agents, input } = fixture(t)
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
