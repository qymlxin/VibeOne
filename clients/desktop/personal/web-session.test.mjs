import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startWeb } from './retain.mjs'

// Exercise the launch pipe with a disposable process. No process listens on a port.
function fixture(t, response = 'VibeOne local Host listening on 127.0.0.1:4331') {
  const data = realpathSync(mkdtempSync(join(tmpdir(), 'vo-web-session ')))
  t.after(() => rmSync(data, { recursive: true, force: true }))
  const web = join(data, 'web')
  const host = join(data, 'vibeone-local')
  const file = join(data, 'desktop-local-data.json')
  const stopped = join(data, 'stopped')
  mkdirSync(web)
  writeFileSync(join(web, 'index.html'), '')
  writeFileSync(join(data, 'chat.sqlite'), 'synthetic', { mode: 0o600 })
  writeFileSync(
    host,
    `#!${process.execPath}
const [cmd,dir,mode] = process.argv.slice(2)
if (cmd!=='serve'||dir!==${JSON.stringify(data)}||mode!=='--until-stdin-closes'||
 process.env.CHAT_WEB!==${JSON.stringify(web)}||process.env.CHAT_LISTEN!=='127.0.0.1:4331'||
 process.env.HOME||process.env.CHAT_NODE)process.exit(1)
process.stdin.resume()
process.stdin.on('end',()=>require('node:fs').appendFileSync(${JSON.stringify(stopped)},'stopped'))
process.stderr.write(${JSON.stringify(response)}+'\\n')
`,
    { mode: 0o700 },
  )
  const session = Object.assign(new EventEmitter(), {
    isPersistent: () => false,
    setPermissionCheckHandler() {},
    setPermissionRequestHandler() {},
    setDevicePermissionHandler() {},
    setDisplayMediaRequestHandler() {},
    webRequest: {
      onBeforeRequest(fn) {
        this.filter = fn
      },
    },
  })
  const page = Object.assign(new EventEmitter(), { session })
  const native = { app: { isPackaged: true } }
  const start = (keep = false) =>
    startWeb(
      session,
      { host, data, web },
      { keep, fatal: () => assert.fail('unexpected host loss') },
      native,
    )
  return { start, stopped, file, session, page, native, host }
}

test('temporary web sessions own the child and never open retained data', async (t) => {
  const { start, file, stopped, page, session } = fixture(t)
  writeFileSync(file, 'untouched', { mode: 0o600 })
  const web = await start()
  web.attach(page)
  web.loaded()
  const allowed = () => {
    let result
    session.webRequest.filter(
      { url: 'http://127.0.0.1:4331/', webContentsId: 15, resourceType: 'mainFrame' },
      ({ cancel }) => {
        result = !cancel
      },
    )
    return result
  }
  assert.equal(allowed(), true)
  assert.equal(existsSync(stopped), false)
  await Promise.all([web.stop(), web.stop()])
  assert.equal(allowed(), false)
  assert.equal(readFileSync(stopped, 'utf8'), 'stopped')
  assert.equal(readFileSync(file, 'utf8'), 'untouched')
})

function retained(t) {
  const owned = fixture(t)
  const { session, native, stopped } = owned
  const next = { preferences: [['theme', 'dark']], records: [] }
  const calls = []
  const helper = Object.assign(new EventEmitter(), {
    id: 9,
    mainFrame: {},
    ipc: new EventEmitter(),
    loadURL(url) {
      assert.equal(url, 'http://127.0.0.1:4331/healthz')
      this.mainFrame.url = url
    },
    getURL() {
      return this.mainFrame.url
    },
    isDestroyed() {
      return this.closed === true
    },
    close() {
      this.closed = true
    },
    send(key, data) {
      assert.equal(existsSync(stopped), false)
      const name = key.split(':').at(-1)
      if (name === 'restore') assert.deepEqual(data, { preferences: [], records: [] })
      calls.push(name)
      this.ipc.emit(
        key,
        { sender: this, senderFrame: this.mainFrame },
        name === 'capture' ? next : true,
      )
    },
  })
  native.app.getAppPath = () => '/packaged'
  native.WebContentsView = class {
    constructor({ webPreferences }) {
      assert.equal(webPreferences.session, session)
      this.webContents = helper
    }
  }
  return { ...owned, helper, calls, next }
}

test('KEEP saves once before releasing the child and closes the private helper', async (t) => {
  const { start, page, calls, helper, file, next, stopped } = retained(t)
  const web = await start(true)
  web.attach(page)
  web.loaded()
  await Promise.all([web.stop(), web.stop()])
  assert.deepEqual(calls, ['check', 'restore', 'capture'])
  assert.equal(helper.closed, true)
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).data, next)
  assert.equal(readFileSync(stopped, 'utf8'), 'stopped')
})

test('refuse a replaced executable before spawning and a failed bind before loading any view', async (t) => {
  const replaced = fixture(t)
  renameSync(replaced.host, replaced.host + '.original')
  symlinkSync(replaced.host + '.original', replaced.host)
  await assert.rejects(replaced.start().then((s) => s.stop()))
  assert.ok(!existsSync(replaced.stopped))
  const conflict = fixture(t, 'Address already in use')
  await assert.rejects(conflict.start(true), /Bundled Host startup failed/)
  assert.equal(conflict.session.webRequest.filter, undefined)
  assert.equal(readFileSync(conflict.stopped, 'utf8'), 'stopped')
})

test('KEEP releases the helper and owned Host on startup or renderer failure without saving', async (t) => {
  const bad = retained(t)
  writeFileSync(bad.file, '{', { mode: 0o600 })
  await assert.rejects(bad.start(true))
  assert.equal(readFileSync(bad.file, 'utf8'), '{')
  assert.equal(bad.helper.closed, true)
  assert.equal(readFileSync(bad.stopped, 'utf8'), 'stopped')
  const disconnected = retained(t)
  const live = await disconnected.start(true)
  live.attach(disconnected.page)
  live.loaded()
  disconnected.page.emit('render-process-gone')
  await assert.rejects(live.stop())
  await assert.rejects(live.stop())
  assert.equal(disconnected.helper.closed, true)
  assert.equal(existsSync(disconnected.file), false)
  assert.equal(readFileSync(disconnected.stopped, 'utf8'), 'stopped')
})
