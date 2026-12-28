import { app, BaseWindow, WebContentsView, dialog, ipcMain, session, Tray, Menu } from 'electron'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { preferences } from '../policy.mjs'
import { Roots } from './roots.mjs'
import { Requests, nativeRead } from './requests.mjs'
import { terminalTools } from './pty.mjs'
import { browserTools } from './browser.mjs'
import { diagnostics } from './diagnostics.mjs'
import { workspaceTray } from './tray.mjs'

const local = 'vo-local://panel/index.html'
const mime = { js: 'text/javascript', css: 'text/css', html: 'text/html' }
function offline(dir) {
  const guest = session.fromPartition('tools-' + randomUUID(), { cache: false })
  guest.setPermissionCheckHandler(() => false)
  guest.setPermissionRequestHandler((_c, _p, answer) => answer(false))
  guest.webRequest.onBeforeRequest((req, cb) =>
    cb({ cancel: !req.url.startsWith('vo-local://panel/') }),
  )
  guest.protocol.handle('vo-local', async (request) => {
    const name = new URL(request.url).pathname.slice(1)
    if (!/^[a-zA-Z0-9_.+-]+\.(js|css|html)$/.test(name)) return new Response(null, { status: 404 })
    try {
      return new Response(await readFile(join(dir, name)), {
        headers: { 'Content-Type': mime[name.split('.').at(-1)] + '; charset=utf-8' },
      })
    } catch {
      return new Response(null, { status: 404 })
    }
  })
  return guest
}
const label = (s) => typeof s === 'string' && /^[\w.@:-]{1,128}$/.test(s)
const source = (event, contents) =>
  !contents.isDestroyed() && event.sender === contents && event.senderFrame === contents.mainFrame
export async function openTools(options, origin, chatSession, { managed = false } = {}) {
  const base = app.getAppPath()
  const dir = join(base, app.isPackaged ? '' : 'dist', 'tools')
  const binary = join(app.isPackaged ? process.resourcesPath : join(base, 'dist'), 'vibeone-tools')
  const catalog = JSON.parse(readFileSync(join(dir, 'catalog.json')))
  const alerts = catalog.some((item) => item.name === 'alerts')
    ? (await import('./alerts.mjs')).localAlerts()
    : undefined
  const win = new BaseWindow(options)
  const view = (name, guest) =>
    new WebContentsView({
      webPreferences: {
        ...preferences,
        session: guest,
        preload: join(base, 'tools', name + '.cjs'),
      },
    })
  const chat = view('chat', chatSession)
  const panel = view('local', offline(dir))
  const wc = panel.webContents
  let epoch = randomUUID(),
    hint,
    roots,
    requests,
    width = 540,
    expanded = false,
    visible = false
  const send = (...args) => {
    if (!wc.isDestroyed()) wc.send('vo:update', ...args)
  }
  const emit = (channel, event) => send('stream', channel, event)
  const term = terminalTools({ binary, emit })
  const web = browserTools({ win, origin, emit })
  const tray = workspaceTray(
    { win, icon: options.icon, report, suspend, confirm: confirmChange, managed },
    { app, dialog, Tray, Menu },
  )
  let reporting = false
  const awake = () => !win.isDestroyed() && win.isVisible() && !win.isMinimized()
  async function report() {
    if (reporting || win.isDestroyed()) return
    reporting = true
    try {
      const info = diagnostics(win, {
        version: app.getVersion(),
        runtime: process.versions.electron,
        apps: catalog.length,
        terminals: term.count(),
        websites: web.count(),
        managed,
      })
      if (awake()) await dialog.showMessageBox(win, info)
      else await dialog.showMessageBox(info)
    } catch {
      throw Error('无法打开桌面诊断，请重试')
    } finally {
      reporting = false
    }
  }
  let terminalDeadline = 0
  let interaction = 0
  function suspend() {
    interaction++
    terminalDeadline = 0
    requests?.revoke()
    web.revoke()
  }
  function gesture(event) {
    if (visible && awake() && source(event, wc) && event.senderFrame.url === local)
      terminalDeadline = performance.now() + 5000
  }
  function release() {
    terminalDeadline = 0
    requests?.close()
    term.close()
    web.close()
    epoch = randomUUID()
  }
  function snapshot() {
    const project = roots?.view()
    if (project)
      project.enabled = project.enabled.filter((name) => catalog.some((item) => item.name === name))
    const indicators =
      alerts && project?.enabled.includes('alerts') ? { alerts: alerts.snapshot() } : {}
    return {
      epoch,
      hint,
      visible,
      expanded,
      tray: tray.active(),
      ...project,
      ...indicators,
      managed,
    }
  }
  function publish(state = snapshot()) {
    tray.indicators(state.alerts)
    send('state', state)
  }
  function layout() {
    if (win.isDestroyed()) return
    const [w, h] = win.getContentSize()
    const right = visible ? (expanded || w < 820 ? w : Math.max(390, Math.min(width, w - 400))) : 0
    const bounds = { x: w - right, y: 0, width: right, height: h }
    panel.setVisible(visible)
    chat.setVisible(right < w)
    if (right < w) chat.setBounds({ x: 0, y: 0, width: w - right, height: h })
    if (visible) panel.setBounds(bounds)
    web.layout(bounds, visible)
  }
  function toggle() {
    if (visible) suspend()
    expanded = false
    visible = !visible
    layout()
    publish()
    ;(visible ? wc : chat.webContents).focus()
  }
  function reset() {
    alerts?.reset()
    tray.disable()
    release()
    roots = requests = hint = undefined
    visible = false
    layout()
    publish()
  }
  async function confirmChange({ message, detail, button }) {
    if (!visible || !awake()) return false
    const version = interaction
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      message,
      detail,
      buttons: ['取消', button],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    })
    return response === 1 && visible && awake() && version === interaction
  }
  function context(event, data) {
    if (!source(event, chat.webContents) || !event.senderFrame.url.startsWith(origin + '/')) return
    if (!data || ![data.user, data.project, data.session].every(label)) return reset()
    const { user, project, session } = data
    if (user !== hint?.user || project !== hint?.project) tray.disable()
    const switched =
      !hint || user !== hint.user || project !== hint.project || session !== hint.session
    if (switched) {
      alerts?.reset()
      release()
      roots = new Roots(join(app.getPath('userData'), 'local-projects'), origin, data)
      requests = new Requests(
        binary,
        roots,
        async ({ path, created }) => {
          if (!visible || !awake()) return false
          const { response } = await dialog.showMessageBox(win, {
            type: 'warning',
            message: '删除这份本机产物？',
            detail:
              path +
              ' · ' +
              new Date(created).toLocaleString() +
              '\n只删除本机副本，源文件不受影响。此操作无法撤销。',
            buttons: ['取消', '删除本机副本'],
            defaultId: 0,
            cancelId: 0,
          })
          return response === 1 && visible && awake()
        },
        confirmChange,
      )
      requests.installed = new Set(catalog.map((app) => app.name))
    }
    alerts?.observe(
      session === '@home' ? undefined : { running: data.running, waiting: data.waiting },
    )
    hint = {
      user,
      project,
      session,
      revision: Number.isSafeInteger(data.revision) ? data.revision : 0,
      dark: data.dark === true,
    }
    try {
      const state = snapshot()
      if (switched) {
        width = state.preferences.width
        expanded = false
        state.expanded = false
        layout()
      }
      publish(state)
    } catch {
      reset()
    }
  }
  function remoteToggle(event) {
    if (source(event, chat.webContents)) toggle()
  }
  async function dispatch(event, action, key, ...args) {
    if (!source(event, wc) || event.senderFrame.url !== local) throw Error('拒绝访问本机工具')
    if (action === 'state') return snapshot()
    if (action === 'toggle') return toggle()
    if (key !== epoch || !roots) throw Error('当前会话已切换')
    const [plugin, id, command, params] = args
    const version = interaction
    const current = () => key === epoch && visible && awake() && version === interaction
    if (action !== 'desktop' && action !== 'request' && !current()) throw Error('请先打开本机工具')
    if (action === 'diagnostics') {
      return report()
    }
    if (action === 'tray') {
      if (args[0] === true) await tray.enable(current)
      else if (args[0] === false) tray.disable()
      else throw Error('收起设置无效')
      if (current()) publish()
      return
    }
    if (action === 'fold' && visible) {
      width = roots.view().preferences.width
      toggle()
      return
    }
    if (action === 'expand' && visible) {
      expanded = !expanded
      layout()
      publish()
      return
    }
    if (action === 'width' && visible && Number.isFinite(args[0])) {
      const next = Math.round(Math.max(390, Math.min(2600, args[0])))
      if (args[1] === true) roots.configure({ width: next }, requests.installed)
      const wasExpanded = expanded
      expanded = false
      width = next
      layout()
      if (args[1] === true || wasExpanded) publish()
      return
    }
    if (action === 'preferences') {
      if (!visible) throw Error('请先打开本机工具')
      roots.configure(args[0], requests.installed)
      publish()
      return
    }
    if (action === 'check') {
      const data = roots.read()
      const root = data.roots.find((r) => r.id === id && id === data.selection[roots.key])
      if (!visible || !root) throw Error('请选择本机工作目录')
      const result = await nativeRead(binary, root, 'check', {})
      if (key !== epoch || !visible) throw Error('当前会话已切换')
      return result.ready === true
    }
    if (action === 'add') {
      const result = await dialog.showOpenDialog(win, {
        title: '仅选择受信任的本机项目目录',
        properties: ['openDirectory', 'multiSelections', 'createDirectory'],
      })
      if (!current() || result.canceled) return
      roots.add(result.filePaths)
      release()
    } else if (action === 'select' || action === 'remove') {
      const count = action === 'remove' ? roots.artifactCount(id) : 0
      if (count) {
        const { response } = await dialog.showMessageBox(win, {
          type: 'question',
          message: '保留本机记录并解除目录关联？',
          detail:
            '此目录仍有 ' +
            count +
            ' 份本机副本、任务或恢复记录。可先取消，在文件操作中恢复文件，或移除不需要的记录。重新授权同一目录后可查看保留的内容。',
          buttons: ['取消', '保留并解除关联'],
          defaultId: 0,
          cancelId: 0,
        })
        if (response !== 1 || !current()) return
      }
      roots.change(action, id, count)
      release()
    } else {
      if (!catalog.some((item) => item.name === plugin)) throw Error('插件未安装')
      if (action === 'enable' || action === 'disable') {
        if (action === 'enable' && plugin === 'terminal') {
          const { response } = await dialog.showMessageBox(win, {
            type: 'warning',
            message: '允许在本机启动交互终端？',
            detail: '终端拥有当前系统用户的权限，可以离开工作目录。仅在信任本机项目时启用。',
            buttons: ['取消', '启用终端'],
            defaultId: 0,
            cancelId: 0,
          })
          if (!current() || response !== 1) return
        }
        roots.enable(plugin, action === 'enable')
        if (action === 'disable') {
          requests.revoke()
          if (plugin === 'alerts') alerts?.stop()
          if (plugin === 'browser') web.close()
          if (plugin === 'terminal') {
            terminalDeadline = 0
            term.close()
          }
        }
      } else if (action === 'link' || action === 'unlink') {
        if (plugin !== 'changes' || !visible) throw Error('插件无此权限')
        await requests.link(
          id,
          action === 'link'
            ? async () => {
                const result = await dialog.showOpenDialog(win, {
                  title: '为当前工作树或子模块选择主仓库根目录',
                  properties: ['openDirectory'],
                })
                if (result.canceled || !current()) return
                return result.filePaths[0]
              }
            : undefined,
        )
      } else if (action === 'request') {
        if (plugin === 'skills' && !current()) throw Error('请先打开本机工具')
        if (plugin === 'editor' && command === '/sessions/' + id + '/save') {
          const root = roots.authorize(id, plugin)
          if (
            !current() ||
            !params ||
            !['path', 'original', 'text'].every((k) => typeof params[k] === 'string') ||
            params.path.length > 1024 ||
            Buffer.byteLength(params.text) > 262144 ||
            Buffer.byteLength(params.original) > 262144
          )
            throw Error('保存请求不符合要求')
          const checked = await nativeRead(binary, root, 'file', { path: params.path })
          if (checked.binary || checked.truncated || checked.text !== params.original)
            throw Error('文件已更改，请先保留草稿并重新读取')
          if (!current()) throw Error('当前会话已切换')
          const { response } = await dialog.showMessageBox(win, {
            type: 'warning',
            message: '替换本机文件？',
            detail:
              join(root.path, params.path) +
              '\n\n将写入 ' +
              Buffer.byteLength(params.text) +
              ' 字节。此操作会替换原文件，可能改变扩展属性和访问控制列表。',
            buttons: ['取消', '确认保存'],
            defaultId: 0,
            cancelId: 0,
          })
          if (response !== 1) throw Error('已取消保存，修改仍在本页')
          if (!current()) throw Error('请返回原会话并重新确认')
          return nativeRead(binary, roots.authorize(id, plugin), 'save', params)
        }
        return requests.run(plugin, id, command, params)
      } else if (action === 'desktop') {
        if (plugin === 'alerts' && alerts) {
          const permit = () => current() && roots.read().enabled.includes('alerts')
          const changed = await alerts.act(command, params, permit, confirmChange)
          if (current()) publish()
          return changed
        }
        if (command === 'open_external' && !current()) throw Error('请先打开本机工具')
        if (plugin === 'browser' && roots.read().enabled.includes(plugin))
          return web.invoke(command, params)
        if (plugin === 'terminal') {
          if (command === 'terminal_open') {
            const approved = current() && performance.now() < terminalDeadline
            terminalDeadline = 0
            if (!approved) throw Error('请点击本机工具区中的终端按钮')
          }
          return term.invoke(command, params, roots.authorize(id, plugin))
        }
        throw Error('插件无此权限')
      } else throw Error('未知操作')
    }
    publish()
  }
  win.contentView.addChildView(chat)
  win.contentView.addChildView(panel)
  layout()
  win.on('resize', layout)
  win.on('hide', suspend)
  win.on('minimize', suspend)
  for (const contents of [wc, chat.webContents]) {
    contents.on('before-input-event', (event, key) => {
      const shortcut =
        key.key?.toLowerCase() === 'j' || (contents === chat.webContents && key.key === '\\')
      if ((key.meta || key.control) && !key.isComposing && shortcut && key.type === 'keyDown') {
        event.preventDefault()
        if (!key.isAutoRepeat) toggle()
      }
    })
    contents.on('render-process-gone', reset)
  }
  chat.webContents.on('did-start-navigation', (_event, _url, inPlace, isMain) => {
    if (isMain && !inPlace) reset()
  })
  ipcMain.on('vo:terminal-intent', gesture)
  ipcMain.on('vo:hint', context)
  ipcMain.on('vo:toggle', remoteToggle)
  ipcMain.handle('vo:tools', dispatch)
  win.on('closed', () => {
    alerts?.reset()
    tray.dispose()
    release()
    ipcMain.removeHandler('vo:tools')
    ipcMain.off('vo:terminal-intent', gesture)
    ipcMain.off('vo:hint', context)
    ipcMain.off('vo:toggle', remoteToggle)
    for (const item of [wc, chat.webContents]) if (!item.isDestroyed()) item.close()
  })
  await wc.loadURL(local)
  return { window: win, page: chat.webContents }
}
