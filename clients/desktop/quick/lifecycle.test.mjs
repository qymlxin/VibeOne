import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import {
  chmodSync,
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
import { PassThrough, Readable } from 'node:stream'
import test from 'node:test'
import { launchHost, prepare } from './lifecycle.mjs'

test('startup initializes once, requires private directories and rejects linked resources', (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'quick host ')))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const resource = join(home, 'packaged')
  const host = join(resource, 'vibeone-local')
  const web = join(resource, 'web')
  const data = join(home, 'VibeOne-personal-v1')
  mkdirSync(web, { recursive: true })
  writeFileSync(host, 'fixture', { mode: 0o700 })
  writeFileSync(join(web, 'index.html'), 'fixture')
  let count = 0
  const init = (file, args, options) => {
    assert.equal(file, host)
    assert.deepEqual(args, ['init', data])
    assert.deepEqual(options.env, {})
    assert.equal(options.stdio, 'ignore')
    count++
    mkdirSync(data, { mode: 0o700 })
    return { status: 0 }
  }
  const launch = () => prepare(home, resource, init)
  const { profile } = launch()
  assert.equal(profile, join(data, 'desktop-quick'))
  assert.equal(lstatSync(profile).mode & 0o777, 0o700)
  launch()
  assert.equal(count, 1)
  chmodSync(data, 0o755)
  assert.throws(launch)
  chmodSync(data, 0o700)
  rmSync(profile, { recursive: true })
  symlinkSync(home, profile)
  assert.throws(launch)
  rmSync(profile)
  rmSync(data, { recursive: true })
  symlinkSync(home, data)
  assert.throws(launch)
  rmSync(data)
  rmSync(host)
  symlinkSync(join(web, 'index.html'), host)
  assert.throws(launch)
  assert.equal(count, 1)
})

const owner = 'a'.repeat(64),
  worker = 'b'.repeat(64)
const ready = { type: 'ready', owner }
function fixture(options = {}) {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    exitCode: null,
    signalCode: null,
  })
  const state = { out: [], requests: 0, lost: 0, closed: 0 }
  const config = {
    host: '/bundled/host',
    data: '/private/data',
    web: '/bundled/web',
    resource: '/bundled',
  }
  child.stdin.on('data', (line) => state.out.push(JSON.parse(line.toString())))
  child.stdin.on('finish', () => {
    state.closed++
    child.emit('close', 0)
  })
  const start = (file, args, params) => {
    assert.equal(file, config.host)
    assert.deepEqual(args, ['serve', config.data, '--desktop'])
    assert.deepEqual(params, {
      cwd: config.resource,
      env: { CHAT_LISTEN: '127.0.0.1:4331', CHAT_WEB: config.web },
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    return child
  }
  const request = (options, send) => {
    state.requests++
    assert.equal(options.hostname, '127.0.0.1')
    assert.equal(options.port, 4331)
    assert.equal(options.path, '/v1/me')
    assert.equal(options.agent, false)
    assert.equal(options.headers.Authorization, 'Bearer ' + owner)
    const res = Readable.from([Buffer.from(JSON.stringify(state.profile))])
    res.statusCode = state.code ?? 200
    send(res)
    return new EventEmitter()
  }
  const send = (data) => child.stdout.write(JSON.stringify(data) + '\n')
  const launch = launchHost(config, () => state.lost++, { start, request, ...options })
  return { child, state, send, launch }
}

test('supervised Host uses bounded private messages and lists only active personal projects', async () => {
  const { launch, send, state, child } = fixture()
  const line = JSON.stringify(ready)
  child.stdout.write(line.slice(0, 15))
  assert.equal(state.requests, 0)
  child.stdout.write(line.slice(15) + '\n')
  const host = await launch
  const project = { id: 'VO', name: 'Fixture', role: 'admin', extra: 'not returned' }
  state.profile = {
    user: { id: 'owner' },
    projects: [project],
    personalProjects: true,
    host: 'local',
  }
  assert.deepEqual(await host.projects(), [{ id: 'VO', name: 'Fixture' }])
  state.profile.projects[0].role = 'member'
  await assert.rejects(host.projects(), /offline/)
  state.code = 302
  await assert.rejects(host.projects(), /offline/)
  const first = host.enable('VO', ['codex'])
  await assert.rejects(host.enable('VO', ['claude']), /offline/)
  send({ type: 'enabled', worker })
  assert.equal(await first, worker)
  const stop = host.disable()
  send({ type: 'disabled' })
  await stop
  const later = host.enable('VO', ['claude'])
  send({ type: 'error', reason: 'project' })
  await assert.rejects(later, /project/)
  assert.equal(host.alive(), true)
  assert.deepEqual(state.out, [
    { action: 'enable', project: 'VO', engines: ['codex'] },
    { action: 'disable' },
    { action: 'enable', project: 'VO', engines: ['claude'] },
  ])
  await Promise.all([host.stop(), host.stop()])
  assert.equal(host.alive(), false)
  assert.equal(state.closed, 1)
  assert.equal(state.lost, 0)
  await assert.rejects(host.projects())
  assert.equal(state.requests, 3)
})

test('occupied port, unexpected protocol, oversized input and startup timeout never contact a listener', async () => {
  for (const action of [
    ({ child }) => child.emit('exit', 1),
    ({ send }) => send({ type: 'ready', owner: 'wrong' }),
    ({ send }) => send({ ...ready, extra: 'ignore' }),
    ({ child }) => child.stdout.write('x'.repeat(1026)),
    ({ child }) => child.stdout.write('{}\n{}\n'),
    () => {},
  ]) {
    const f = fixture({ timeout: 15 })
    action(f)
    await assert.rejects(f.launch, /offline/)
    assert.equal(f.state.requests, 0)
    assert.equal(f.state.closed, 1)
  }
})

test('loss or invalidation of the pipe revokes access and cancels unresolved grants', async () => {
  for (const fail of [
    ({ child }) => child.emit('exit', 127),
    ({ child }) => child.stdin.emit('error', Error('untrusted details')),
    ({ send }) => send({ type: 'enabled', worker: owner }),
    ({ send }) => send({ type: 'disabled' }),
  ]) {
    const f = fixture()
    f.send(ready)
    const host = await f.launch
    const result = host.enable('VO', ['codex'])
    fail(f)
    await assert.rejects(result, { message: 'offline' })
    assert.equal(host.alive(), false)
    assert.equal(f.state.lost, 1)
    await host.stop()
    assert.equal(f.state.lost, 1)
  }
})

test('only local targets create personal paths and each tool mode reuses its legacy directory', async (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'profiles-')))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const support = join(home, 'Library/Application Support')
  const { shellProfile, toolProfile } = await import('./lifecycle.mjs')
  assert.equal(shellProfile(home), join(support, 'VibeOne Desktop'))
  const data = join(home, 'VibeOne-personal-v1')
  assert.equal(toolProfile(home, { mode: 'remote' }), join(support, 'VibeOne Connect'))
  assert.ok(!lstatSync(data, { throwIfNoEntry: false }))
  mkdirSync(data, { mode: 0o700 })
  const profile = join(data, 'desktop-quick')
  assert.equal(toolProfile(home, { mode: 'local' }, { profile, data }), profile)
  for (const keep of [false, true])
    assert.equal(
      toolProfile(home, { mode: 'web', keep }, { data }),
      join(data, keep ? 'desktop-local' : 'desktop'),
    )
  assert.throws(() => shellProfile('/'))
  const other = join(home, 'other')
  mkdirSync(other)
  symlinkSync(join(home, 'Library'), join(other, 'Library'))
  assert.throws(() => shellProfile(other))
})
