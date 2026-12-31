import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { openTools } from '../tools/window.mjs'

const origin = 'http://127.0.0.1:4331'
function fixture(t) {
  const base = mkdtempSync(join(tmpdir(), 'vo-tool-window-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const tools = join(base, 'dist/tools')
  mkdirSync(tools, { recursive: true })
  writeFileSync(join(tools, 'catalog.json'), '[{"name":"browser"},{"name":"terminal"}]')
  const native = {
    app: { getAppPath: () => base },
    session: {
      fromPartition: () =>
        Object.assign(new EventEmitter(), {
          setPermissionCheckHandler() {},
          setPermissionRequestHandler() {},
          webRequest: { onBeforeRequest() {} },
          setDevicePermissionHandler() {},
          setDisplayMediaRequestHandler() {},
          protocol: { handle() {}, unhandle() {} },
          closeAllConnections() {},
          clearData() {},
        }),
    },
    dialog: { showOpenDialog: async () => ({ filePaths: [tools] }) },
    WebContentsView: class {
      constructor() {
        const ipc = Object.assign(new EventEmitter(), {
          handle(key, fn) {
            this[key] = fn
          },
          removeHandler(key) {
            delete this[key]
          },
        })
        this.webContents = Object.assign(new EventEmitter(), {
          ipc,
          mainFrame: { url: origin + '/' },
          async loadURL(url) {
            this.mainFrame.url = url
          },
          isDestroyed() {
            return !!this.closed
          },
          close() {
            this.closed = true
            this.emit('destroyed')
          },
          send() {},
          focus() {},
          setWindowOpenHandler() {},
        })
      }
      setBounds() {}
      setVisible() {}
    },
    BaseWindow: class extends EventEmitter {
      views = []
      contentView = { addChildView: (v) => this.views.push(v) }
      isDestroyed() {
        return !!this.closed
      }
      isVisible() {
        return true
      }
      isMinimized() {
        return false
      }
      getContentSize() {
        return [900, 640]
      }
      destroy() {
        this.closed = true
        this.emit('closed')
      }
    },
  }
  const open = async (profile) => {
    const work = await openTools(
      {},
      origin,
      {},
      { managed: true, profile: join(base, profile) },
      native,
    )
    const { window, page } = work
    const { webContents: panel } = window.views[1]
    const event = (sender) => ({ sender, senderFrame: sender.mainFrame })
    page.ipc.emit('vo:hint', event(page), { project: 'VO', user: 'owner', session: 'first' })
    page.ipc.emit('vo:toggle', event(page))
    const invoke = (...args) => panel.ipc['vo:tools'](event(panel), ...args)
    return { ...work, panel, invoke }
  }
  return { open, native }
}

test('switching tool profiles retires the old callers and isolates roots at the same origin', async (t) => {
  const { open } = fixture(t)
  const first = await open('quick')
  await first.invoke('add', (await first.invoke('state')).epoch)
  assert.equal((await first.invoke('state')).roots.length, 1)
  first.window.destroy()
  await first.closed
  assert.equal(first.window.listenerCount('resize'), 0)
  assert.equal(first.panel.listenerCount('before-input-event'), 0)
  assert.equal(first.page.listenerCount('did-start-navigation'), 0)
  assert.equal(first.page.ipc.listenerCount('vo:hint'), 0)
  assert.equal(first.panel.ipc['vo:tools'], undefined)
  assert.ok(first.panel.isDestroyed() && first.page.isDestroyed())
  const second = await open('remote')
  assert.deepEqual((await second.invoke('state')).roots, [])
  second.window.destroy()
  await second.closed
  const again = await open('quick')
  assert.equal((await again.invoke('state')).roots.length, 1)
  again.window.destroy()
  await again.closed
})

test('closing drains active tool operations while rejecting stale picker results', async (t) => {
  const { open, native } = fixture(t)
  const picker = Promise.withResolvers()
  native.dialog.showOpenDialog = () => picker.promise
  const work = await open('quick')
  const pending = work.invoke('add', (await work.invoke('state')).epoch)
  work.window.destroy()
  let closed = false
  work.closed.then(() => {
    closed = true
  })
  await setImmediate()
  assert.equal(closed, false)
  picker.resolve({ filePaths: [native.app.getAppPath()] })
  await pending
  await work.closed
  assert.equal(closed, true)
  const next = await open('quick')
  assert.deepEqual((await next.invoke('state')).roots, [])
  next.window.destroy()
  await next.closed
})

test('a failed panel start releases both views and permits another attempt', async (t) => {
  const { open, native } = fixture(t)
  const original = native.WebContentsView
  const made = []
  native.WebContentsView = class extends original {
    constructor(options) {
      super(options)
      made.push(this.webContents)
      this.webContents.loadURL = async () => {
        throw Error('missing offline assets')
      }
    }
  }
  await assert.rejects(open('quick'), /missing offline assets/)
  assert.ok(made.every((wc) => wc.isDestroyed()))
  native.WebContentsView = original
  const next = await open('quick')
  next.window.destroy()
  await next.closed
})

test('a workspace waits for preview session cleanup before a new Host opens', async (t) => {
  const { open, native } = fixture(t)
  const work = await open('quick')
  const cleanup = Promise.withResolvers()
  const preview = native.session.fromPartition()
  native.session.fromPartition = () => preview
  preview.clearData = () => cleanup.promise
  const { epoch } = await work.invoke('state')
  await work.invoke('enable', epoch, 'browser')
  await work.invoke('desktop', epoch, 'browser', null, 'browser_open', {
    id: 'page',
    events: { id: 'channel' },
    bounds: { x: 0, y: 0, width: 400, height: 400 },
    address: 'https://preview.invalid/',
  })
  const contents = work.window.views[2].webContents
  const destroy = contents.close.bind(contents)
  let closing = false
  contents.close = () => {
    closing = true
  }
  work.window.destroy()
  assert.ok(closing)
  let closed = false
  work.closed.then(() => {
    closed = true
  })
  await setImmediate()
  assert.equal(closed, false)
  cleanup.resolve()
  await setImmediate()
  assert.equal(closed, false)
  destroy()
  await work.closed
})

test(
  'closed waits for the workspace terminal helper to exit',
  { skip: process.platform === 'win32', timeout: 10000 },
  async (t) => {
    const { open, native } = fixture(t)
    native.dialog.showMessageBox = async () => ({ response: 1 })
    const base = native.app.getAppPath()
    const stopped = join(base, 'stopped')
    writeFileSync(
      join(base, 'dist/vibeone-tools'),
      `#!${process.execPath}
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
  const {type}=JSON.parse(line)
  if(type==='open') console.log('{"type":"ready","name":"bash"}')
  if(type==='close') require('node:fs').writeFileSync(${JSON.stringify(stopped)},'stopped')
})
`,
      { mode: 0o700 },
    )
    const work = await open('quick')
    await work.invoke('add', (await work.invoke('state')).epoch)
    const { epoch, current } = await work.invoke('state')
    await work.invoke('enable', epoch, 'terminal')
    work.panel.ipc.emit('vo:terminal-intent', {
      sender: work.panel,
      senderFrame: work.panel.mainFrame,
    })
    await work.invoke('desktop', epoch, 'terminal', current, 'terminal_open', {
      id: randomUUID(),
      events: { id: randomUUID() },
      cols: 80,
      rows: 24,
      cwd: current,
    })
    work.window.destroy()
    await work.closed
    assert.equal(readFileSync(stopped, 'utf8'), 'stopped')
  },
)

test('a failed panel constructor retires the partially built workspace', async (t) => {
  const { open, native } = fixture(t)
  let chat, window
  native.BaseWindow = class extends native.BaseWindow {
    constructor() {
      super()
      window = this
    }
  }
  native.WebContentsView = class extends native.WebContentsView {
    constructor() {
      if (chat) throw Error('no panel')
      super()
      chat = this.webContents
    }
  }
  await assert.rejects(open('quick'), /no panel/)
  assert.ok(window.isDestroyed() && chat.isDestroyed())
})
