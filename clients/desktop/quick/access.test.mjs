import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { EventEmitter } from 'node:events'
import { origin, ownerHeaders, bindSettings, personalMenu } from './access.mjs'

test('the personal application menu delegates only quit and editing to native roles', () => {
  for (const [locale, label] of [
    ['zh-CN', '编辑'],
    ['en-US', 'Edit'],
  ]) {
    const menu = personalMenu(
      { name: 'VibeOne', getLocale: () => locale },
      { buildFromTemplate: (template) => template },
    )
    assert.deepEqual(
      menu.map((item) => item.label),
      ['VibeOne', label],
    )
    const actions = menu.flatMap((item) => item.submenu).filter((item) => item.type !== 'separator')
    assert.deepEqual(
      actions.map((item) => item.role),
      ['quit', 'undo', 'redo', 'cut', 'copy', 'paste', 'selectAll'],
    )
    assert.deepEqual(
      actions.map((item) => item.accelerator),
      [
        'Command+Q',
        'Command+Z',
        'Command+Shift+Z',
        'Command+X',
        'Command+C',
        'Command+V',
        'Command+A',
      ],
    )
    assert.ok(actions.every((item) => !item.click && !item.submenu))
  }
})

function example() {
  const frame = { url: origin + '/#/VO' }
  const page = { id: 7, mainFrame: frame, isDestroyed: () => false, ipc: new EventEmitter() }
  const request = {
    url: origin + '/v1/me',
    method: 'GET',
    webContents: page,
    webContentsId: page.id,
    initiatorOrigin: origin,
    resourceType: 'xhr',
    frame,
    requestHeaders: { Authorization: 'Bearer vo-personal-window' },
  }
  return { frame, page, request }
}

test('only exact personal chat owner routes receive a private request header', () => {
  const { page, request } = example()
  const project = 'P' + 'c'.repeat(32)
  const prefix = '/v1/projects/' + project + '/'
  const allowed = (path, method = 'GET') => {
    const headers = { ...request.requestHeaders, Origin: origin }
    const { requestHeaders } = ownerHeaders(
      page,
      { ...request, url: origin + path, method, requestHeaders: headers },
      'ephemeral',
    )
    assert.deepEqual(requestHeaders, { Authorization: 'Bearer ephemeral', Origin: origin })
    assert.equal(headers.Authorization, 'Bearer vo-personal-window')
  }
  for (const path of [
    '/v1/me',
    '/v1/me/activity/active/0',
    '/v1/personal/projects',
    '/v1/projects/VO/space',
    prefix + 'resources/library/0',
    prefix + 'resources/insights/current',
    prefix + 'resources/records/requirements',
    prefix + 'sessions/92df88d1-d50b-4019-9259-2241fdf44405?limit=40&before=12',
  ])
    allowed(path)
  for (const path of [prefix + 'commands', prefix + 'lookup', '/v1/personal/projects'])
    allowed(path, 'POST')
  const denied = (options) =>
    assert.deepEqual(ownerHeaders(page, { ...request, ...options }, 'ephemeral'), { cancel: true })
  for (const path of [
    '/v1/',
    '/v1/admin',
    '/v1/me?a=1',
    '/v1/nodes/VO/poll',
    '/v1/devices',
    '/v1/projects/Pwrong/space',
    prefix + 'devices',
    prefix + 'resources/records/other',
    prefix + 'resources/records/requirements?user=owner',
    prefix + 'resources/records/requirements/extra',
    prefix + 'commands',
    '/assets/main.js',
    '/healthz',
  ])
    denied({ url: origin + path })
  for (const options of [
    { webContentsId: 8 },
    { webContents: {} },
    { frame: { ...page.mainFrame } },
    { frame: null },
    { url: origin + '.invalid/v1/me' },
    { url: 'http://localhost:4331/v1/me' },
    { initiatorOrigin: undefined },
    { initiatorOrigin: 'https://invalid.example' },
    { resourceType: 'mainFrame' },
    { method: 'PUT' },
    {
      method: 'POST',
      url: origin + prefix + 'resources/records/requirements',
      requestHeaders: { ...request.requestHeaders, Origin: origin },
    },
    { method: 'POST', url: origin + prefix + 'commands' },
    { requestHeaders: {} },
    { requestHeaders: { Authorization: 'Bearer foreign' } },
    { requestHeaders: { ...request.requestHeaders, authorization: 'Bearer twice' } },
    { requestHeaders: { ...request.requestHeaders, Origin: 'https://other.invalid' } },
  ])
    denied(options)
  assert.deepEqual(ownerHeaders(page, request, undefined), { cancel: true })
  page.isDestroyed = () => true
  denied({})
  assert.deepEqual(
    ownerHeaders(page, { method: 'GET', url: origin + '/', requestHeaders: {} }, 'ephemeral'),
    { cancel: false },
  )
})

test('personal preload offers only fire-and-forget settings and quit for a sandboxed main page', () => {
  const preload = readFileSync(new URL('bridge.cjs', import.meta.url), 'utf8')
  let bridge, listener
  const refreshes = []
  const sent = []
  function install(href, main = true, sandboxed = true) {
    runInNewContext(preload, {
      process: { isMainFrame: main, sandboxed },
      location: { href },
      window: { dispatchEvent: (event) => refreshes.push(event) },
      Event,
      require: () => ({
        contextBridge: {
          exposeInMainWorld(name, api) {
            assert.equal(name, 'vibeonePersonal')
            bridge = api
          },
        },
        ipcRenderer: {
          send: (...args) => sent.push(args),
          on(name, callback) {
            assert.equal(name, 'vo:personal:refresh')
            listener = callback
          },
        },
      }),
    })
  }
  install(origin + '/healthz')
  install(origin + '/', false)
  install(origin + '/', true, false)
  install('https://other.invalid/')
  assert.equal(bridge, undefined)
  assert.equal(listener, undefined)
  install(origin + '/#/VO')
  listener({ sender: 'private' }, 'sensitive')
  assert.equal(refreshes.length, 1)
  assert.equal(refreshes[0].type, 'vo:personal:refresh')
  assert.deepEqual(Object.keys(refreshes[0]), [])
  assert.deepEqual(Object.keys(bridge).sort(), ['open', 'quit'])
  bridge.open('/path')
  bridge.open({ project: 'VO' })
  assert.equal(bridge.open('VO', 'ignored'), undefined)
  assert.equal(bridge.quit('ignored'), undefined)
  assert.deepEqual(sent, [['vo:personal:open', 'VO'], ['vo:personal:quit']])
})

test('settings requests reject stale pages, channels with payloads and unrelated frames', async () => {
  const { page, frame } = example()
  const from = { sender: page, senderFrame: frame }
  const actions = []
  bindSettings(page, { open: (id) => actions.push(id) }, () => actions.push('quit'))
  page.ipc.emit('vo:personal:open', from, 'VO', 'other')
  page.ipc.emit('vo:personal:open', from, 'TEAM')
  page.ipc.emit('vo:personal:open', { ...from, sender: {} }, 'VO')
  page.ipc.emit('vo:personal:quit', { ...from, senderFrame: {} })
  page.ipc.emit('vo:personal:quit', from, 'other')
  page.ipc.emit('vo:personal:open', from, 'VO')
  await Promise.resolve()
  page.ipc.emit('vo:personal:quit', from)
  frame.url = 'http://localhost:4331/'
  page.ipc.emit('vo:personal:quit', from)
  assert.deepEqual(actions, ['VO', 'quit'])
})

test('only a sandboxed offline connection document gets the chooser, with no user-selected IPC channels', () => {
  const code = readFileSync(new URL('connection.cjs', import.meta.url), 'utf8')
  const url = 'vo-local://connection/index.html'
  const calls = []
  function probe(href, isMainFrame = true, sandboxed = true) {
    let result
    runInNewContext(code, {
      process: { isMainFrame, sandboxed },
      location: { href },
      require: () => ({
        contextBridge: {
          exposeInMainWorld(name, api) {
            assert.equal(name, 'vibeoneConnection')
            result = api
          },
        },
        ipcRenderer: { invoke: (...args) => calls.push(args), send: (...args) => calls.push(args) },
      }),
    })
    return result
  }
  for (const href of [
    origin + '/',
    'vo-local://setup/index.html',
    url + '#',
    'https://example.org/',
  ])
    assert.equal(probe(href), undefined)
  assert.equal(probe(url, false), undefined)
  assert.equal(probe(url, true, false), undefined)
  const api = probe(url)
  assert.deepEqual(Object.keys(api).sort(), ['cancel', 'current', 'select'])
  api.current('unused')
  api.select({ mode: 'web', keep: 'KEEP' }, 'unused')
  api.cancel('unused')
  assert.deepEqual(calls, [
    ['vo:connection:current'],
    ['vo:connection:select', { mode: 'web', keep: 'KEEP' }],
    ['vo:connection:cancel'],
  ])
})
