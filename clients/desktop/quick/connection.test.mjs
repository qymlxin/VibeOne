import assert from 'node:assert/strict'
import { test } from 'node:test'
import { connections, destination } from './connection.mjs'
import { personalMenu } from './access.mjs'

const local = { mode: 'local' }
const web = { mode: 'web', keep: '' }
const remote = { mode: 'remote', address: 'https://example.org' }
test('the offline selector owns a closed set of destinations and per-visit retention', () => {
  assert.deepEqual(destination(local), local)
  assert.deepEqual(destination(web), { mode: 'web', keep: false })
  assert.deepEqual(destination({ ...web, keep: 'KEEP' }), { mode: 'web', keep: true })
  for (const [address, origin] of [
    ['https://example.org', 'https://example.org'],
    ['https://Host.EXAMPLE:443/', 'https://host.example'],
    ['https://my-host:8443', 'https://my-host:8443'],
    ['http://localhost:80/', 'http://localhost'],
    ['http://127.0.0.1:4331', 'http://127.0.0.1:4331'],
    ['http://[::1]:5555/', 'http://[::1]:5555'],
    ['https://[2001:db8::1]', 'https://[2001:db8::1]'],
  ])
    assert.deepEqual(destination({ mode: 'remote', address }), { mode: 'remote', origin })
  for (const request of [
    undefined,
    {},
    'local',
    [],
    { mode: 'server' },
    { ...local, address: '' },
    { ...remote, keep: 'KEEP' },
    { ...local, edit: true },
    { ...web, keep: true },
    { ...web, keep: 'keep' },
    { mode: 'web' },
    { ...remote, token: 'x' },
  ])
    assert.equal(destination(request), null)
})

test('no credentials, ambiguous hosts, paths or cleartext outside loopback', () => {
  for (const address of [
    null,
    {},
    '',
    'example.org',
    'file:///tmp',
    'javascript:alert(1)',
    'http://example.org',
    'http://127.1',
    'http://2130706433',
    'http://0x7f000001',
    'http://127.0.0.01',
    'https://a:b@example.org',
    'https://@example.org',
    'https://%65xample.org',
    'https://example.org#',
    'https://example.org/?',
    'https://example.org//',
    'https://example.org/x/..',
    'https://example.org\\a',
    'https://example.org/s',
    'https://example.org%2F',
    'https://example.org:0',
    'https://host:',
    'https://a:0443',
    'https://a:65536',
    'https://[::::]',
    'http://[::2]',
    'https://a..b',
    'https://-bad',
    'https://bad-.com',
    'https://a.',
    'https://bad name',
    ' https://localhost',
    'https://localhost\n',
    'https://' + 'x'.repeat(64),
  ])
    assert.equal(destination({ mode: 'remote', address }), null, String(address))
})

function mock() {
  const trail = []
  const exits = []
  let gate, fail
  const work = connections(
    async (target, signal, exit) => {
      const label = target.mode
      trail.push('open ' + label)
      if (fail === label) throw Error('private')
      exits.push(exit)
      return {
        signal,
        async stop() {
          trail.push('stop ' + label)
          exit(true)
          await gate
          if (fail === 'stop') throw Error('private')
          trail.push('closed ' + label)
        },
      }
    },
    (failed) => trail.push('exit ' + failed),
  )
  return {
    trail,
    exits,
    work,
    wait: (promise) => {
      gate = promise
    },
    fail: (name) => {
      fail = name
    },
  }
}

test('validate first, drain the previous workspace once, then open without late callbacks', async () => {
  const { work, trail, wait, exits } = mock()
  assert.deepEqual(await work.change(remote), { ok: true })
  assert.equal(work.current().target.origin, remote.address)
  assert.deepEqual(await work.change({ ...remote, address: 'http://example.org' }), {
    ok: false,
    reason: 'address',
  })
  assert.deepEqual(trail, ['open remote'])
  let release
  wait(
    new Promise((done) => {
      release = done
    }),
  )
  const switching = work.change(local)
  assert.deepEqual(await work.change(web), { ok: false, reason: 'busy' })
  assert.deepEqual(trail, ['open remote', 'stop remote'])
  release()
  assert.deepEqual(await switching, { ok: true })
  exits[0](true)
  assert.deepEqual(trail, ['open remote', 'stop remote', 'closed remote', 'open local'])
  exits[1](false)
  assert.equal(trail.at(-1), 'exit false')
  await Promise.all([work.close(), work.close()])
  assert.deepEqual(trail.slice(-2), ['stop local', 'closed local'])
  assert.equal(work.current(), undefined)
  assert.equal((await work.change(local)).ok, false)
})
test('a failed close or load never falls back and can be retried without leaking the error', async () => {
  const { work, trail, fail } = mock()
  await work.change(web)
  fail('stop')
  assert.deepEqual(await work.change(remote), { ok: false, reason: 'close' })
  assert.deepEqual(trail, ['open web', 'stop web'])
  fail('remote')
  assert.deepEqual(await work.change(remote), { ok: false, reason: 'remote' })
  assert.equal(work.current(), undefined)
  assert.deepEqual(await work.change(local), { ok: true })
  await work.close()
})

test('quit during a load cancels the transition and drains a late result', async () => {
  let notify, finish
  const started = new Promise((resolve) => {
    notify = resolve
  })
  const pending = new Promise((resolve) => {
    finish = resolve
  })
  let stopped = 0
  const work = connections(
    async (_, signal) => {
      notify(signal)
      await pending
      return {
        stop: async () => {
          stopped++
        },
      }
    },
    () => assert.fail('late close'),
  )
  const changing = work.change(remote)
  const signal = await started
  const quitting = work.close()
  assert.equal(signal.aborted, true)
  finish()
  assert.equal((await changing).ok, false)
  await quitting
  assert.equal(stopped, 1)
  assert.equal(work.current(), undefined)
})

test('switch only opens a native picker and the browser action is optional', () => {
  const trail = []
  const menu = (browser) =>
    personalMenu(
      { name: 'VibeOne', getLocale: () => 'zh-CN' },
      { buildFromTemplate: (t) => t },
      () => trail.push('picker'),
      browser,
    )
  const settings = menu().find((x) => x.label === '连接').submenu
  assert.equal(settings.length, 1)
  assert.equal(settings[0].id, 'switch-connection')
  assert.equal(settings[0].accelerator, 'Command+Shift+K')
  settings[0].click()
  menu(() => trail.push('web'))
    .find((x) => x.label === '连接')
    .submenu[1].click()
  assert.deepEqual(trail, ['picker', 'web'])
})
