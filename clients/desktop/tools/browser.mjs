import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { preferences } from '../policy.mjs'

const require = createRequire(import.meta.url)
const previews = new WeakSet()
const headerHeight = 92
const blocked = '仅可打开聊天服务以外的 HTTP 或 HTTPS 网页'

export function isPreviewSession(session) {
  return previews.has(session)
}

function hostKey(url) {
  const host = url.hostname.replace(/\.+$/, '')
  // Block aliases of the local Host too. Other ports can serve the user's dev site.
  if (
    /^(?:127(?:\.\d{1,3}){3}|\[::ffff:7f[\da-f]{2}:[\da-f]{1,4}\])$/.test(host) ||
    ['0.0.0.0', 'localhost', '[::1]', '[::]'].includes(host) ||
    host.endsWith('.localhost')
  )
    return 'localhost'
  return host
}

function address(value, chat) {
  if (
    typeof value !== 'string' ||
    value.length > 8192 ||
    !/^https?:\/\//i.test(value) ||
    /[\u0000-\u001f\u007f\\]/.test(value)
  )
    return null
  try {
    const url = new URL(value)
    if (
      url.username ||
      url.password ||
      (url.protocol === chat.protocol && url.port === chat.port && hostKey(url) === hostKey(chat))
    )
      return null
    return url.href
  } catch {
    return null
  }
}

function privateSession(session, chat) {
  const isolated = session.fromPartition('preview-' + randomUUID(), { cache: false })
  previews.add(isolated)
  isolated.setPermissionCheckHandler(() => false)
  isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  isolated.setDevicePermissionHandler(() => false)
  isolated.setDisplayMediaRequestHandler((_request, callback) => callback(null))
  isolated.on('will-download', (event) => event.preventDefault())
  // Includes redirects, subframes, fetches and background requests.
  isolated.webRequest.onBeforeRequest(({ url }, callback) =>
    callback({
      cancel: !isPreviewSession(isolated) || !address(url, chat),
    }),
  )
  return isolated
}

function rectangle(box) {
  if (
    !box ||
    ![box.x, box.y, box.width, box.height].every((n) => Number.isFinite(n) && n >= 0 && n <= 100000)
  )
    return null
  return { x: box.x, y: box.y, width: box.width, height: box.height }
}

// Layout is in the tool renderer's coordinate space. Only the parent supplies
// the position of that renderer inside the window.
function place(tab, panel, win) {
  const box = tab.bounds
  const view = tab.view
  if (!tab.visible || !box || !panel || win.isDestroyed()) {
    view.setVisible(false)
    return
  }
  const content = win.getContentBounds()
  const x = Math.ceil(panel.x + box.x)
  const y = Math.ceil(panel.y + Math.max(box.y, headerHeight))
  const width =
    Math.floor(Math.min(content.width, panel.x + panel.width, panel.x + box.x + box.width)) - x
  const height =
    Math.floor(Math.min(content.height, panel.y + panel.height, panel.y + box.y + box.height)) - y
  if (width < 8 || height < 8) {
    view.setVisible(false)
    return
  }
  view.setBounds({ x, y, width, height })
  view.setVisible(true)
}

function identifier(value) {
  return (
    typeof value === 'string' && value.length > 0 && value.length <= 128 && /^[\w.:-]+$/.test(value)
  )
}

export function browserTools({ win, origin, emit }, native = require('electron')) {
  const chat = new URL(origin)
  const tabs = new Map()
  const clearing = new Set()
  let panel, pending

  function release(isolated, contents) {
    previews.delete(isolated)
    const work = [isolated.closeAllConnections(), isolated.clearData()]
    if (contents && !contents.isDestroyed()) {
      work.push(new Promise((done) => contents.once('destroyed', done)))
      contents.close({ waitForBeforeUnload: false })
    }
    const cleanup = Promise.allSettled(work)
    clearing.add(cleanup)
    void cleanup.then(() => clearing.delete(cleanup))
  }

  function remove(tab) {
    if (tabs.get(tab.id) !== tab) return
    tabs.delete(tab.id)
    if (!win.isDestroyed()) win.contentView.removeChildView(tab.view)
    release(tab.isolated, tab.wc)
  }

  function open({ id, address: input, bounds, events }) {
    const url = address(input, chat)
    if (!url) throw Error(blocked)
    if (
      !identifier(events?.id) ||
      Object.keys(events).length !== 1 ||
      [...tabs.values()].some((tab) => tab.channel === events.id) ||
      !rectangle(bounds)
    )
      throw Error('网页视图参数无效')
    if (tabs.has(id) || tabs.size >= 8) throw Error('请先关闭已有网页视图')
    const isolated = privateSession(native.session, chat)
    let view
    try {
      view = new native.WebContentsView({ webPreferences: { ...preferences, session: isolated } })
    } catch {
      release(isolated)
      throw Error('无法创建网页视图')
    }
    const wc = view.webContents
    const tab = {
      id,
      view,
      wc,
      channel: events.id,
      isolated,
      bounds: rectangle(bounds),
      visible: false,
    }
    tabs.set(id, tab)
    let current = url
    let state = ''
    function update(next, target) {
      if (tabs.get(id) !== tab || win.isDestroyed()) return
      const nextURL = address(target, chat) ?? current
      if (next === state && nextURL === current) return
      current = nextURL
      state = next
      emit(tab.channel, { id, state, url: current })
    }
    function guard(event) {
      if (!address(event.url, chat)) {
        event.preventDefault()
        if (event.isMainFrame !== false) update('error')
      }
    }
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('will-attach-webview', (e) => e.preventDefault())
    wc.on('will-prevent-unload', (e) => e.preventDefault())
    for (const name of ['will-navigate', 'will-frame-navigate', 'will-redirect']) wc.on(name, guard)
    wc.on('did-start-navigation', (event) => {
      if (event.isMainFrame) update('loading', event.url)
    })
    wc.on('did-navigate-in-page', (_event, url, main) => {
      if (main) update('loaded', url)
    })
    wc.on('did-finish-load', () => {
      if (state !== 'error') update('loaded', wc.getURL())
    })
    wc.on('did-fail-load', (_event, code, _message, url, main) => {
      if (main && code !== -3) update('error', url)
    })
    wc.on('render-process-gone', () => update('error'))
    wc.once('destroyed', () => remove(tab))
    // A network stall must not delay layout, cancellation or scope disposal.
    tab.navigate = (target) => {
      update('loading', target)
      void wc.loadURL(target).catch((error) => {
        if (current === target && error?.code !== 'ERR_ABORTED') update('error')
      })
    }
    try {
      view.setVisible(false)
      win.contentView.addChildView(view)
      tab.navigate(url)
    } catch {
      remove(tab)
      throw Error('无法打开网页')
    }
  }

  async function external(input) {
    const url = address(input, chat)
    if (!url) throw Error(blocked)
    if (pending) throw Error('请先处理当前确认窗口')
    const request = {}
    pending = request
    try {
      const result = await native.dialog.showMessageBox(win, {
        type: 'question',
        message: '在系统浏览器中打开此网页？',
        detail: url,
        buttons: ['取消', '打开'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      })
      if (result.response === 1 && request === pending && !win.isDestroyed())
        await native.shell.openExternal(url)
    } finally {
      if (request === pending) pending = undefined
    }
  }

  async function invoke(command, args) {
    if (win.isDestroyed()) throw Error('窗口已关闭')
    if (command === 'open_external') return external(args?.url)
    if (!identifier(args?.id)) throw Error('网页视图标识无效')
    if (command === 'browser_open') return open(args)
    const tab = tabs.get(args.id)
    if (!tab) {
      if (command === 'browser_layout' || (command === 'browser_action' && args.action === 'close'))
        return
      throw Error('网页视图已关闭')
    }
    const wc = tab.wc
    if (command === 'browser_layout') {
      tab.bounds = rectangle(args.bounds)
      tab.visible = args.visible === true
      place(tab, panel, win)
    } else if (command === 'browser_action') {
      switch (args.action) {
        case 'navigate': {
          const url = address(args.address, chat)
          if (!url) throw Error(blocked)
          tab.navigate(url)
          break
        }
        case 'reload':
          wc.reload()
          break
        case 'back':
          if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack()
          break
        case 'forward':
          if (wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward()
          break
        case 'close':
          remove(tab)
          break
        default:
          throw Error('不支持此网页操作')
      }
    } else throw Error('不支持此网页操作')
  }

  function layout(bounds, visible) {
    panel = visible === true ? rectangle(bounds) : null
    for (const tab of tabs.values()) place(tab, panel, win)
  }

  function revoke() {
    pending = undefined
  }
  function close() {
    revoke()
    for (const tab of tabs.values()) remove(tab)
    return Promise.all(clearing)
  }
  return { invoke, layout, close, revoke, count: () => tabs.size }
}
