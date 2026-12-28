import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { workspaceTray } from '../tools/tray.mjs'

function setup(platform = 'darwin', managed = false) {
  const state = {
    visible: true,
    minimized: false,
    appQuit: 0,
    confirms: 0,
    suspended: 0,
    reports: 0,
    approve: true,
    quit: false,
    failures: false,
  }
  const win = Object.assign(new EventEmitter(), {
    isDestroyed: () => !!state.closed,
    isVisible: () => state.visible,
    isMinimized: () => state.minimized,
    close() {
      const event = {
        preventDefault() {
          this.prevented = true
        },
      }
      win.emit('close', event)
      if (event.prevented) return
      state.closed = true
      win.emit('closed')
    },
    minimize() {
      state.minimized = true
      win.emit('minimize')
    },
    restore() {
      state.minimized = false
      win.emit('restore')
    },
    hide() {
      state.visible = false
      win.emit('hide')
    },
    show() {
      state.visible = true
      win.emit('show')
    },
    focus() {
      state.focused = true
    },
  })
  const app = Object.assign(new EventEmitter(), {
    quit() {
      state.appQuit++
      app.emit('before-quit')
      win.close()
    },
  })
  const icon = {
    resize({ width, height }) {
      assert.equal(width, height)
      assert.equal(width, platform === 'darwin' ? 18 : 24)
      return { isEmpty: () => false }
    },
  }
  class Tray extends EventEmitter {
    constructor(image) {
      super()
      assert.equal(image.isEmpty(), false)
      state.tray = this
    }
    setToolTip(text) {
      assert.equal(text, 'VibeOne')
    }
    setContextMenu(items) {
      if (state.failures) throw Error('sensitive OS error')
      this.items = items
    }
    isDestroyed() {
      return !!this.destroyed
    }
    destroy() {
      assert.ok(!this.destroyed)
      this.destroyed = true
    }
  }
  const native = {
    app,
    Tray,
    Menu: { buildFromTemplate: (template) => template },
    dialog: {
      async showMessageBox(...args) {
        state.quitPrompt = args.at(-1)
        state.parent = args.length === 2
        return { response: (await state.quit) ? 1 : 0 }
      },
    },
  }
  const mode = workspaceTray(
    {
      win,
      icon,
      managed,
      async report() {
        state.reports++
      },
      suspend() {
        state.suspended++
      },
      async confirm(info) {
        state.confirms++
        state.prompt = info
        return state.approve
      },
    },
    native,
    platform,
  )
  const enable = () => mode.enable(() => !state.stale)
  const item = (label) => state.tray.items.find((v) => v.label === label)
  const click = (label) => item(label).click()
  return { state, mode, win, app, enable, click, item }
}

test('closing exits by default and a cancelled or stale tray grant adds no menu or listener', async () => {
  const { win, mode, state, enable } = setup()
  assert.equal(mode.active(), false)
  state.approve = false
  await enable()
  assert.match(state.prompt.detail, /收起不会锁定/)
  assert.equal(mode.active(), false)
  state.approve = true
  const pending = enable()
  state.stale = true
  await pending
  assert.equal(state.tray, undefined)
  assert.equal(win.listenerCount('close'), 0)
  win.close()
  assert.ok(state.closed)
})

test('menu installation failure leaves default close, a retry works and stale menus cannot act', async () => {
  const { win, mode, state, enable, item, app } = setup()
  state.failures = true
  await assert.rejects(
    enable(),
    (e) => /托盘不可用/.test(e.message) && !e.message.includes('sensitive'),
  )
  assert.ok(state.tray.destroyed)
  assert.equal(mode.active(), false)
  assert.equal(win.listenerCount('close'), 0)
  state.failures = false
  await enable()
  const old = state.tray
  const stale = item('收起窗口')
  mode.disable()
  assert.equal(app.listenerCount('activate'), 0)
  assert.ok(old.destroyed)
  await enable()
  stale.click()
  assert.ok(state.visible)
  mode.dispose()
  mode.dispose()
  win.close()
  assert.ok(state.closed)
})

test('macOS menu restores on activation and confirmed Quit lets the window close', async () => {
  const { win, state, mode, app, click, item, enable } = setup()
  await enable()
  await enable()
  assert.equal(state.confirms, 1)
  assert.equal(mode.active(), true)
  assert.equal(item('VibeOne · 窗口已打开').enabled, false)
  await click('桌面诊断…')
  assert.equal(state.reports, 1)
  win.close()
  assert.ok(!state.closed && !state.visible)
  assert.equal(state.suspended, 1)
  assert.equal(item('VibeOne · 窗口已收起').enabled, false)
  app.emit('activate')
  assert.ok(state.visible && state.focused)
  click('收起窗口')
  await click('退出桌面（Host 继续运行）')
  assert.equal(state.parent, false)
  assert.equal(state.quitPrompt.defaultId, 0)
  assert.match(state.quitPrompt.detail, /独立 Host 继续运行/)
  assert.equal(state.appQuit, 0)
  click('打开 VibeOne')
  state.quit = true
  await click('退出桌面（Host 继续运行）')
  assert.equal(state.appQuit, 1)
  assert.ok(state.closed && state.tray.destroyed)
  assert.equal(app.listenerCount('activate'), 0)
  assert.equal(win.listenerCount('close'), 0)
})

test('logout while folded exposes no project or diagnostics and keeps a route to restore', async () => {
  const { win, state, mode, click, item, enable } = setup()
  await enable()
  win.close()
  mode.disable()
  assert.equal(mode.active(), false)
  assert.equal(state.visible, false)
  assert.equal(item('桌面诊断…'), undefined)
  click('打开 VibeOne')
  assert.ok(state.visible && state.tray.destroyed)
  win.close()
  assert.ok(state.closed)
})

test('a personal tray warns that quitting will stop the supervised Rust Host', async () => {
  const { state, enable, item, click } = setup('darwin', true)
  await enable()
  assert.match(state.prompt.detail, /本机 Host 将停止/)
  assert.equal(item('退出桌面（Host 继续运行）'), undefined)
  await click('退出桌面（停止本机 Host）')
  assert.match(state.quitPrompt.detail, /本机 Host 将停止/)
  assert.equal(state.appQuit, 0)
})

test('Linux retains a task-switcher route and app shutdown bypasses close interception', async () => {
  const { win, state, mode, app, enable } = setup('linux')
  await enable()
  win.close()
  assert.ok(state.visible && state.minimized)
  state.tray.emit('click')
  assert.ok(state.focused && !state.minimized)
  app.quit()
  assert.ok(state.closed && state.tray.destroyed)
  assert.equal(mode.active(), false)
  assert.equal(state.tray.listenerCount('click'), 0)
})

test('overlapping and replaced approvals cannot revive a tray or quit the next session', async () => {
  const { state, mode, enable, click } = setup()
  const before = Promise.withResolvers()
  state.approve = before.promise
  const pending = enable()
  await assert.rejects(enable(), /本机工具/)
  before.resolve(true)
  await pending
  assert.equal(state.confirms, 1)
  const exit = Promise.withResolvers()
  state.quit = exit.promise
  const quitting = click('退出桌面（Host 继续运行）')
  mode.disable()
  await enable()
  exit.resolve(true)
  await quitting
  assert.equal(state.appQuit, 0)
  assert.ok(mode.active())
  mode.dispose()
})

test('a separately approved tray exposes only fixed, inert indicators until withdrawal', async () => {
  const { state, mode, win, item, enable } = setup()
  const flags = {
    watching: true,
    pending: true,
    ended: true,
    title: 'sensitive-text',
    id: 'private',
  }
  mode.indicators(flags)
  assert.equal(state.tray, undefined)
  await enable()
  const labels = ['● 有待办', '● 执行已结束']
  for (const label of labels) assert.deepEqual(item(label), { label, enabled: false })
  assert.ok(!JSON.stringify(state.tray.items).includes('sensitive-text'))
  const menu = state.tray.items
  mode.indicators({ ...flags })
  assert.equal(state.tray.items, menu)
  win.close()
  assert.equal(state.visible, false)
  mode.indicators({ watching: true, pending: 'private', ended: true })
  assert.equal(item(labels[0]), undefined)
  assert.ok(item(labels[1]))
  assert.equal(state.visible, false)
  for (const state of [
    { pending: true, ended: true },
    { watching: true, ended: false },
    undefined,
  ]) {
    mode.indicators(state)
    for (const label of labels) assert.equal(item(label), undefined)
  }
  mode.indicators(flags)
  mode.disable()
  for (const label of labels) assert.equal(item(label), undefined)
  assert.ok(item('打开 VibeOne'))
})
