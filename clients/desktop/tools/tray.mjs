import { hostNotice, windowStatus } from './diagnostics.mjs'

const unavailable = '托盘不可用，仍将关闭即退出。请重试。'
const events = ['show', 'hide', 'minimize', 'restore']

// This capability belongs to the native window. No menu callbacks, caller
// strings, remembered credentials or Host lifecycle handles enter the panel.
export function workspaceTray(
  { win, icon, report, suspend, confirm, managed = false },
  { app, dialog, Tray, Menu },
  platform = process.platform,
) {
  let tray
  let retiring = false
  let prompting = false
  let exiting = false
  let pending = false
  let ended = false
  const active = () => !!tray && !retiring
  const shown = () => !win.isDestroyed() && win.isVisible() && !win.isMinimized()

  function reveal() {
    if (!tray || win.isDestroyed()) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  }
  function fold() {
    if (!active() || !shown()) return
    // Native hide and minimize events can arrive after the current turn.
    suspend()
    if (platform === 'linux') win.minimize()
    else win.hide()
  }
  function close(event) {
    if (!active()) return
    event.preventDefault()
    fold()
  }
  async function quit(instance) {
    if (exiting || !tray || instance !== tray || win.isDestroyed()) return
    exiting = true
    try {
      const info = {
        type: 'warning',
        title: 'VibeOne',
        message: '退出桌面？',
        detail: '请先保存草稿。窗口与本机终端将关闭。' + hostNotice(managed),
        buttons: ['取消', '退出桌面'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      }
      const choice = await (shown()
        ? dialog.showMessageBox(win, info)
        : dialog.showMessageBox(info))
      if (choice.response === 1 && instance === tray && !win.isDestroyed()) app.quit()
    } catch {
      // A missing confirmation must leave the workspace running.
    } finally {
      exiting = false
    }
  }
  function publish() {
    const instance = tray
    const command = (label, run) => ({
      label,
      click: () => {
        if (instance === tray && !win.isDestroyed()) return run()
      },
    })
    const items = [{ label: windowStatus(win), enabled: false }, command('打开 VibeOne', reveal)]
    if (active()) {
      if (pending) items.push({ label: '● 有待办', enabled: false })
      if (ended) items.push({ label: '● 执行已结束', enabled: false })
      if (shown()) items.push(command('收起窗口', fold))
      items.push(command('桌面诊断…', () => active() && report().catch(() => {})))
    }
    items.push(
      { type: 'separator' },
      command(managed ? '退出桌面（停止本机 Host）' : '退出桌面（Host 继续运行）', () =>
        quit(instance),
      ),
    )
    instance.setContextMenu(Menu.buildFromTemplate(items))
  }
  function refresh() {
    if (!tray || win.isDestroyed()) return
    if (retiring && shown()) return dispose()
    try {
      publish()
    } catch {
      // The last valid menu always contains Open and Quit. Keep both routes
      // available even if the desktop environment rejects a status change.
    }
  }
  // A disabled tray stays disabled. No OS notification, click action, title or
  // caller-supplied string can be attached to an indicator.
  function indicators(state) {
    const request = state?.watching === true && state.pending === true
    const execution = state?.watching === true && state.ended === true
    if (request === pending && execution === ended) return
    pending = request
    ended = execution
    if (active()) refresh()
  }
  function dispose() {
    if (!tray) return
    const instance = tray
    tray = undefined
    retiring = false
    app.off('activate', reveal)
    app.off('before-quit', dispose)
    win.off('close', close)
    win.off('closed', dispose)
    for (const event of events) win.off(event, refresh)
    if (platform !== 'darwin') instance.off('click', reveal)
    if (!instance.isDestroyed()) instance.destroy()
  }
  function disable() {
    if (!tray) return
    if (shown() || win.isDestroyed()) return dispose()
    // A remote logout can arrive while folded. It must neither expose a
    // hidden window nor strand the user without an Open action.
    retiring = true
    refresh()
  }
  async function enable(current) {
    if (active()) return
    if (prompting || tray || !shown() || !current()) throw Error('请先返回本机工具')
    prompting = true
    try {
      const approved = await confirm({
        message: '关闭窗口时收起到系统托盘？',
        detail:
          '本次运行中保留登录和终端，收起不会锁定。可从托盘打开或退出。' +
          (platform === 'linux' ? '本机将尝试最小化窗口。' : '') +
          hostNotice(managed),
        button: '启用',
      })
      if (!approved || !current() || !shown()) return
      const size = platform === 'darwin' ? 18 : 24
      const image = icon.resize({ width: size, height: size, quality: 'best' })
      if (image.isEmpty()) throw Error(unavailable)
      tray = new Tray(image)
      tray.setToolTip('VibeOne')
      publish()
      if (platform !== 'darwin') tray.on('click', reveal)
      for (const event of events) win.on(event, refresh)
      win.on('closed', dispose)
      app.on('activate', reveal)
      app.on('before-quit', dispose)
      win.on('close', close)
    } catch {
      dispose()
      throw Error(unavailable)
    } finally {
      prompting = false
    }
  }
  return { active, enable, disable, dispose, indicators }
}
