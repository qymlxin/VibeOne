import { app, BrowserWindow, dialog, nativeTheme, session, shell, screen } from 'electron'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { preferences } from '../policy.mjs'
import { settingsSession } from './settings.mjs'
import { projectId } from './access.mjs'

const base = 'vo-local://setup/'
const url = base + 'index.html'
const assets = {
  'index.html': 'text/html',
  'setup.css': 'text/css',
  'setup.js': 'text/javascript',
  'light.svg': 'image/svg+xml',
  'dark.svg': 'image/svg+xml',
}
function offline(dir) {
  const partition = session.fromPartition('setup-' + randomUUID(), { cache: false })
  partition.setPermissionCheckHandler(() => false)
  partition.setPermissionRequestHandler((_wc, _p, reply) => reply(false))
  partition.setDevicePermissionHandler(() => false)
  partition.setDisplayMediaRequestHandler((_r, reply) => reply(null))
  partition.on('will-download', (event) => event.preventDefault())
  const allowed = (req) =>
    req.method === 'GET' &&
    req.url.startsWith(base) &&
    Object.hasOwn(assets, req.url.slice(base.length))
  partition.webRequest.onBeforeRequest((req, reply) => reply({ cancel: !allowed(req) }))
  partition.protocol.handle('vo-local', async (req) => {
    if (!allowed(req)) return new Response(null, { status: 404 })
    const file = req.url.slice(base.length)
    try {
      const bytes = await readFile(join(dir, 'view', file))
      return new Response(bytes, {
        headers: {
          'Content-Type': assets[file] + '; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      })
    } catch {
      return new Response(null, { status: 404 })
    }
  })
  return partition
}

export function createPanel(context) {
  const { parent } = context
  const dir = join(app.getAppPath(), 'quick')
  let current,
    finishing,
    closed = false
  async function open(project) {
    if (!projectId(project) || closed || parent.isDestroyed()) return
    await finishing
    if (closed || parent.isDestroyed()) return
    if (current) {
      current.window.focus()
      return
    }
    const session = offline(dir)
    const { height } = screen.getDisplayMatching(parent.getBounds()).workAreaSize
    const window = new BrowserWindow({
      parent,
      modal: true,
      show: false,
      useContentSize: true,
      width: 568,
      height: Math.min(624, Math.max(420, height - 108)),
      minWidth: 320,
      minHeight: 420,
      title: '本机智能体 · VibeOne',
      autoHideMenuBar: true,
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#202125' : '#ffffff',
      webPreferences: { ...preferences, session, preload: join(dir, 'setup.cjs') },
    })
    const wc = window.webContents
    const controller = settingsSession({
      ...context,
      project,
      openGuide: (url) => shell.openExternal(url),
      confirmWrite: async ({ project, name, workspace, codex, claude }) => {
        const visible = () =>
          !closed &&
          current?.wc === wc &&
          !window.isDestroyed() &&
          window.isVisible() &&
          !wc.isDestroyed() &&
          wc.getURL() === url
        if (!visible()) return false
        const { response } = await dialog.showMessageBox(window, {
          type: 'warning',
          message: '允许本次修改代码？',
          detail: [
            '项目　' + name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ') + '（' + project + '）',
            '目录　' + workspace,
            '',
            ...(codex ? ['Codex 可新增、修改或删除文件，不逐个文件询问。'] : []),
            ...(claude ? ['Claude Code 每次编辑或写入都需要你在对话中确认。'] : []),
            '',
            '仅适用于本次启用后发给上述智能体的新消息。停用或退出即撤销，已写入的内容不会自动恢复。请先备份，使用模型可能产生费用。',
          ].join('\n'),
          buttons: ['取消', '允许本次修改'],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
        })
        return response === 1 && visible()
      },
      choose: async () => {
        const choice = await dialog.showOpenDialog(window, {
          title: '选择可信的工作目录',
          buttonLabel: '使用此目录',
          properties: ['openDirectory', 'noResolveAliases'],
        })
        return choice.canceled ? undefined : choice.filePaths[0]
      },
    })
    current = { window, wc }
    function fromPanel(event) {
      return (
        !closed &&
        current?.wc === wc &&
        !wc.isDestroyed() &&
        event.sender === wc &&
        event.senderFrame === wc.mainFrame &&
        event.senderFrame?.url === url
      )
    }
    wc.ipc.handle('vo:setup:action', async (event, method, ...args) => {
      if (!fromPanel(event) || (method !== 'status' && !window.isVisible()))
        return { ok: false, reason: 'offline' }
      const result = await controller.request(method, ...args)
      if (method === 'start' || method === 'stop') context.refresh()
      return result
    })
    wc.ipc.on('vo:setup:close', (event) => {
      if (fromPanel(event)) window.close()
    })
    wc.once('render-process-gone', () => {
      if (!window.isDestroyed()) window.destroy()
    })
    window.once('closed', () => {
      current = undefined
      finishing = controller.close()
      session.protocol.unhandle('vo-local')
      context.refresh()
    })
    try {
      await window.loadURL(url)
      if (!closed && !window.isDestroyed()) window.show()
    } catch {
      if (!window.isDestroyed()) window.destroy()
      if (!closed) throw Error('offline')
    }
  }
  return {
    open,
    changed() {
      if (current && !current.wc.isDestroyed()) current.wc.send('vo:setup:stopped')
    },
    async close() {
      closed = true
      if (current && !current.window.isDestroyed()) current.window.destroy()
      await finishing
    },
  }
}
