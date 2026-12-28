import { strict as assert } from 'node:assert'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import { browserTools, isPreviewSession } from '../tools/browser.mjs'

const origin = 'http://127.0.0.1:4320'
const url = 'http://127.0.0.1:8100/'
const panel = { x: 400, y: 20, width: 450, height: 640 }
const bounds = { x: 10, y: 140, width: 400, height: 425 }
const request = { id: 'example', events: { id: 'events' }, bounds, address: url }
const blocked = [
  'file:///tmp/sample',
  'data:text/html,hello',
  'javascript:void(0)',
  'blob:https://example.org/id',
  'https://user:password@example.org',
  'https://example.org/\n',
  'https:\\\\example.org',
  origin + '/v1/me',
  'http://localhost:4320',
  'http://127.1:4320',
  'http://[::1]:4320',
]

function setup() {
  const events = [],
    opened = [],
    views = [],
    sessions = []
  const win = {
    getContentBounds: () => ({ width: 800, height: 600 }),
    isDestroyed: () => false,
    contentView: {
      addChildView: (v) => views.push(v),
      removeChildView: (v) => views.splice(views.indexOf(v), 1),
    },
  }
  const native = {
    session: {
      fromPartition(name, options) {
        assert.match(name, /^preview-[a-f0-9-]{36}$/)
        assert.equal(options.cache, false)
        const s = Object.assign(new EventEmitter(), {
          name,
          setPermissionCheckHandler(fn) {
            this.check = fn
          },
          setPermissionRequestHandler(fn) {
            this.request = fn
          },
          setDevicePermissionHandler(fn) {
            this.device = fn
          },
          setDisplayMediaRequestHandler(fn) {
            this.display = fn
          },
          webRequest: {
            onBeforeRequest(fn) {
              s.before = fn
            },
          },
          closeAllConnections() {
            this.closed = true
          },
          clearData() {
            this.cleared = true
          },
        })
        sessions.push(s)
        return s
      },
    },
    WebContentsView: class {
      constructor({ webPreferences: p }) {
        assert.equal(isPreviewSession(p.session), true)
        assert.equal(p.preload, undefined)
        assert.equal(p.nodeIntegration, false)
        assert.equal(p.contextIsolation, true)
        assert.equal(p.sandbox, true)
        assert.equal(p.webSecurity, true)
        const wc = Object.assign(new EventEmitter(), {
          setWindowOpenHandler(fn) {
            this.popup = fn
          },
          loadURL(value) {
            this.url = value
            return new Promise(() => {})
          },
          getURL() {
            return this.url
          },
          isDestroyed() {
            return !!this.closed
          },
          close() {
            this.closed = true
            this.emit('destroyed')
          },
          reload() {
            this.reloaded = true
          },
          navigationHistory: {
            canGoBack: () => true,
            goBack: () => {
              wc.back = true
            },
            canGoForward: () => false,
            goForward: () => assert.fail('history unavailable'),
          },
        })
        this.webContents = wc
      }
      setVisible(visible) {
        this.visible = visible
      }
      setBounds(bounds) {
        this.bounds = bounds
      }
    },
    shell: { openExternal: (address) => opened.push(address) },
    dialog: { showMessageBox: () => assert.fail('unexpected prompt') },
  }
  const tools = browserTools(
    { win, origin, emit: (channel, event) => events.push([channel, event]) },
    native,
  )
  return { native, tools, events, opened, views, sessions }
}

test('preview denies other protocols, chat requests, permission prompts, downloads and popups', async () => {
  const { tools, views, sessions, events, opened } = setup()
  for (const address of blocked) {
    await assert.rejects(tools.invoke('browser_open', { ...request, address }))
    await assert.rejects(tools.invoke('open_external', { url: address }))
  }
  assert.equal(sessions.length, 0)
  await tools.invoke('browser_open', request)
  const wc = views[0].webContents
  const session = sessions[0]
  assert.deepEqual(wc.popup({ url }), { action: 'deny' })
  assert.equal(session.check(), false)
  assert.equal(session.device(), false)
  session.request(null, 'media', (allow) => assert.equal(allow, false))
  session.display({}, (grants) => assert.equal(grants, null))
  let prevented = 0
  const preventDefault = () => prevented++
  session.emit('will-download', { preventDefault })
  wc.emit('will-attach-webview', { preventDefault })
  wc.emit('will-navigate', { url, preventDefault })
  for (const address of blocked) {
    session.before({ url: address }, ({ cancel }) => assert.equal(cancel, true))
    await assert.rejects(
      tools.invoke('browser_action', { id: request.id, action: 'navigate', address }),
    )
    for (const name of ['will-redirect', 'will-navigate', 'will-frame-navigate'])
      wc.emit(name, { url: address, isMainFrame: true, preventDefault })
  }
  session.before({ url }, ({ cancel }) => assert.equal(cancel, false))
  assert.equal(prevented, blocked.length * 3 + 2)
  assert.equal(events.at(-1)[1].state, 'error')
  assert.ok(events.every(([, e]) => e.url === url))
  assert.deepEqual(opened, [])
  tools.close()
})

test('clip relative bounds to the local panel, below native controls and inside the window', async () => {
  const { tools, views } = setup()
  tools.layout(panel, true)
  await tools.invoke('browser_open', request)
  const view = views[0]
  assert.equal(view.visible, false)
  const resize = (bounds) =>
    tools.invoke('browser_layout', { id: request.id, bounds, visible: true })
  await resize(bounds)
  assert.deepEqual(view.bounds, { x: 410, y: 160, width: 390, height: 425 })
  await resize({ x: 0, y: 0, width: 900, height: 900 })
  assert.deepEqual(view.bounds, { x: 400, y: 112, width: 400, height: 488 })
  tools.layout(panel, false)
  assert.equal(view.visible, false)
  tools.layout(panel, true)
  assert.equal(view.visible, true)
  for (const invalid of [
    { ...bounds, x: -100 },
    { ...bounds, width: NaN },
    { ...bounds, y: 600 },
    { ...bounds, width: 0 },
    null,
  ]) {
    await resize(invalid)
    assert.equal(view.visible, false)
  }
  tools.close()
})

test('navigation does not block cleanup and cannot send stale events across tabs', async () => {
  const { tools, sessions, views, events } = setup()
  await tools.invoke('browser_open', request)
  await assert.rejects(tools.invoke('browser_open', { ...request, id: 'second' }))
  await assert.rejects(
    tools.invoke('browser_open', {
      ...request,
      id: 'second',
      events: { id: 'other', extra: true },
    }),
  )
  await tools.invoke('browser_open', { ...request, id: 'second', events: { id: 'other' } })
  assert.notEqual(sessions[0].name, sessions[1].name)
  const wc = views[0].webContents
  const action = (action, address) =>
    tools.invoke('browser_action', { id: request.id, action, address })
  await action('navigate', url + 'next')
  wc.emit('did-finish-load')
  assert.deepEqual(events.at(-1), [
    'events',
    { id: request.id, state: 'loaded', url: url + 'next' },
  ])
  wc.emit('did-navigate-in-page', {}, url + 'next#part', true)
  assert.equal(events.at(-1)[1].url, url + 'next#part')
  await action('back')
  await action('forward')
  await action('reload')
  assert.ok(wc.back && wc.reloaded)
  await action('close')
  assert.equal(views.length, 1)
  assert.equal(wc.closed, true)
  assert.equal(isPreviewSession(sessions[0]), false)
  assert.ok(sessions[0].closed && sessions[0].cleared)
  sessions[0].before({ url }, ({ cancel }) => assert.equal(cancel, true))
  const count = events.length
  wc.emit('did-finish-load')
  assert.equal(events.length, count)
  tools.close()
  tools.close()
  assert.equal(views.length, 0)
})

test('opening the system browser requires a current affirmative OS dialog', async () => {
  const { native, tools, opened } = setup()
  const external = () => tools.invoke('open_external', { url })
  native.dialog.showMessageBox = async (_win, options) => {
    assert.equal(options.cancelId, 0)
    assert.equal(options.defaultId, 0)
    assert.equal(options.detail, url)
    return { response: 0 }
  }
  await external()
  assert.deepEqual(opened, [])
  native.dialog.showMessageBox = async () => ({ response: 1 })
  await tools.invoke('browser_open', request)
  const hidden = external()
  tools.revoke()
  await hidden
  assert.deepEqual(opened, [])
  assert.equal(tools.count(), 1)
  const stale = external()
  tools.close()
  await stale
  assert.deepEqual(opened, [])
  await external()
  assert.deepEqual(opened, [url])
})

test('native destruction may detach the view before its destroyed event', async () => {
  const { tools, views, sessions } = setup()
  await tools.invoke('browser_open', request)
  const wc = views[0].webContents
  views[0].webContents = undefined
  wc.close()
  assert.equal(views.length, 0)
  assert.equal(isPreviewSession(sessions[0]), false)
  await tools.invoke('browser_action', { id: request.id, action: 'close' })
  await assert.rejects(
    tools.invoke('browser_action', { id: request.id, action: 'navigate', address: url }),
  )
  tools.close()
})
