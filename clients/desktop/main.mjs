import { app, BrowserWindow, Menu, session, dialog, nativeImage, nativeTheme } from 'electron'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { launchOrigin, preferences, restrictContents, restrictSession } from './policy.mjs'

app.enableSandbox()
app.setName('VibeOne')
app.on('window-all-closed', () => app.quit())
app.on('web-contents-created', (_event, contents) => restrictContents(contents))
app.on('login', (event, _contents, _request, _auth, callback) => {
  event.preventDefault()
  callback()
})
app.on('select-client-certificate', (event, _contents, _url, _certificates, callback) => {
  event.preventDefault()
  callback()
})

let mainWindow
async function open(origin) {
  await app.whenReady()
  Menu.setApplicationMenu(null)
  const isolated = session.fromPartition('chat-' + randomUUID(), { cache: false })
  restrictSession(isolated, origin)
  const icon = nativeImage.createFromPath(
    join(app.getAppPath(), app.isPackaged ? '' : 'dist', 'vibeone.png'),
  )
  if (!icon.isEmpty()) app.dock?.setIcon(icon)
  mainWindow = new BrowserWindow({
    title: 'VibeOne',
    width: 1280,
    height: 840,
    minWidth: 460,
    minHeight: 480,
    show: false,
    icon,
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#181818' : '#ffffff',
    webPreferences: { ...preferences, session: isolated },
  })
  mainWindow.removeMenu()
  while (!mainWindow.isDestroyed()) {
    try {
      await mainWindow.loadURL(origin + '/')
      if (!mainWindow.isDestroyed()) mainWindow.show()
      return
    } catch {
      if (mainWindow.isDestroyed()) return
      const zh = app.getLocale().startsWith('zh')
      const { response } = await dialog.showMessageBox({
        type: 'warning',
        title: 'VibeOne',
        message: zh ? '无法连接到 VibeOne' : 'Unable to connect to VibeOne',
        detail: zh ? '请检查 Host 服务和网络连接。' : 'Check the Host service and your connection.',
        buttons: zh ? ['重试', '退出'] : ['Retry', 'Quit'],
        defaultId: 0,
        cancelId: 1,
      })
      if (response !== 0) {
        app.quit()
        return
      }
    }
  }
}
const origin = launchOrigin(process.env.CHAT_ORIGIN)
if (!origin || app.commandLine.hasSwitch('no-sandbox')) {
  console.error(
    'Set CHAT_ORIGIN to an HTTPS or loopback HTTP origin and enable the system sandbox.',
  )
  app.exit(1)
} else {
  void open(origin).catch(() => {
    console.error('The desktop window could not start.')
    app.exit(1)
  })
}
