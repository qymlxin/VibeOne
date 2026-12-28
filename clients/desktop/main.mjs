import {
  app,
  protocol,
  BrowserWindow,
  Menu,
  session,
  dialog,
  nativeImage,
  nativeTheme,
} from 'electron'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { launchOrigin, preferences, restrictContents, restrictSession } from './policy.mjs'

const withTools = app.isPackaged
  ? Boolean(process.resourcesPath && existsSync(join(process.resourcesPath, 'vibeone-tools')))
  : process.env.VIBEONE_TOOLS === '1'
let preview = () => false
if (withTools) {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'vo-local', privileges: { secure: true, standard: true, supportFetchAPI: true } },
  ])
  preview = (await import('./tools/browser.mjs')).isPreviewSession
}
app.enableSandbox()
app.setName('VibeOne')
app.on('window-all-closed', () => app.quit())
app.on('web-contents-created', (_event, contents) => {
  if (!preview(contents.session)) restrictContents(contents)
})
app.on('login', (event, _contents, _request, _auth, callback) => {
  event.preventDefault()
  callback()
})
app.on('select-client-certificate', (event, _contents, _url, _certificates, callback) => {
  event.preventDefault()
  callback()
})

const keep = app.commandLine.hasSwitch('keep-personal-data')
let mainWindow
async function open(origin) {
  await app.whenReady()
  Menu.setApplicationMenu(null)
  const isolated = session.fromPartition('chat-' + randomUUID(), { cache: false })
  let retained
  if (keep) {
    if (!withTools || !app.isPackaged || process.platform !== 'darwin') throw Error()
    retained = await (await import('./personal/retain.mjs')).startPersonal(isolated, origin)
  } else restrictSession(isolated, origin)
  const icon = nativeImage.createFromPath(
    join(app.getAppPath(), app.isPackaged ? '' : 'dist', 'vibeone.png'),
  )
  if (!icon.isEmpty()) app.dock?.setIcon(icon)
  const options = {
    title: 'VibeOne',
    width: 1280,
    height: 840,
    minWidth: 460,
    minHeight: 480,
    show: false,
    icon,
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#181818' : '#ffffff',
  }
  let page
  if (withTools) {
    const tools = await import('./tools/window.mjs')
    const host = await tools.openTools(options, origin, isolated, { managed: !!retained })
    mainWindow = host.window
    page = host.page
  } else {
    mainWindow = new BrowserWindow({
      ...options,
      webPreferences: { ...preferences, session: isolated },
    })
    mainWindow.removeMenu()
    page = mainWindow.webContents
  }
  retained?.attach(page)
  while (!mainWindow.isDestroyed()) {
    try {
      await page.loadURL(origin + '/')
      retained?.loaded()
      if (!mainWindow.isDestroyed()) mainWindow.show()
      return
    } catch {
      if (mainWindow.isDestroyed()) return
      if (retained) throw Error()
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
    console.error(
      keep
        ? '本机数据模式启动失败，请检查目录、端口和保留文件。原文件未改动。Check the personal package, port and data.'
        : 'The desktop window could not start.',
    )
    app.exit(1)
  })
}
