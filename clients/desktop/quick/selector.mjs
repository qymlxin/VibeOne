import { app, BrowserWindow, nativeTheme, screen } from 'electron'
import { join } from 'node:path'
import { preferences } from '../policy.mjs'
import { offline } from './offline.mjs'

const url = 'vo-local://connection/index.html'

// Keep this window independent of the old Host. It must survive even if a
// switch closes the previous window and then fails to connect.
export function selector({ current, select, dismiss, fatal }) {
  const dir = join(app.getAppPath(), 'quick')
  const session = offline(dir, 'connection')
  const { height } = screen.getPrimaryDisplay().workAreaSize
  const window = new BrowserWindow({
    show: false,
    useContentSize: true,
    width: 512,
    height: Math.min(current() ? 548 : 440, Math.max(420, height - 90)),
    minWidth: 320,
    minHeight: 420,
    title: 'VibeOne',
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#202125' : '#ffffff',
    webPreferences: { ...preferences, session, preload: join(dir, 'connection.cjs') },
  })
  const wc = window.webContents
  let pending = false,
    selected = false,
    disposed = false
  const trusted = (event) =>
    !disposed &&
    !wc.isDestroyed() &&
    event.sender === wc &&
    event.senderFrame === wc.mainFrame &&
    event.senderFrame?.url === url
  wc.ipc.handle('vo:connection:current', (event, ...extra) => {
    if (!trusted(event) || extra.length) throw Error('offline')
    const value = current()
    if (!value) return null
    return value.mode === 'remote'
      ? { mode: value.mode, origin: value.origin }
      : { mode: value.mode }
  })
  wc.ipc.handle('vo:connection:select', async (event, request, ...extra) => {
    if (!trusted(event) || !window.isVisible() || pending || extra.length)
      return { ok: false, reason: 'busy' }
    pending = true
    try {
      const result = await select(request)
      selected = result.ok
      if (selected && !window.isDestroyed()) window.destroy()
      return result
    } finally {
      pending = false
    }
  })
  wc.ipc.on('vo:connection:cancel', (event, ...extra) => {
    if (trusted(event) && !pending && !extra.length) window.close()
  })
  wc.once('render-process-gone', () => {
    if (!disposed) fatal()
  })
  window.on('close', (event) => {
    if (pending) event.preventDefault()
  })
  window.once('closed', () => {
    session.protocol.unhandle('vo-local')
    if (!disposed) dismiss(selected)
  })
  function show() {
    if (window.isDestroyed()) return
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
  }
  return {
    async open() {
      await window.loadURL(url)
      show()
    },
    show,
    dispose() {
      disposed = true
      if (!window.isDestroyed()) window.destroy()
    },
  }
}
