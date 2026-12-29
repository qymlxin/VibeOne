// Only the independent personal bundle has this entry point. Never select a
// server or switch to a different launch mode using user input or arguments.
import {
  app,
  dialog,
  Menu,
  nativeImage,
  nativeTheme,
  protocol,
  session,
  utilityProcess,
} from 'electron'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { restrictContents, restrictSession } from '../policy.mjs'
import { isPreviewSession } from '../tools/browser.mjs'
import { openTools } from '../tools/window.mjs'
import { bindSettings, origin, personalMenu } from './access.mjs'
import { detector } from './detect.mjs'
import { prepare, launchHost } from './lifecycle.mjs'
import { supervisor } from './supervisor.mjs'
import { createPanel } from './panel.mjs'
import { resolveWorker } from './components.mjs'

app.enableSandbox()
app.setName('VibeOne')
protocol.registerSchemesAsPrivileged([
  { scheme: 'vo-local', privileges: { secure: true, standard: true, supportFetchAPI: true } },
])
app.on('web-contents-created', (_event, contents) => {
  if (!isPreviewSession(contents.session)) restrictContents(contents)
})
app.on('login', (event, _contents, _request, _auth, callback) => {
  event.preventDefault()
  callback()
})
app.on('select-client-certificate', (event, _contents, _url, _certificates, callback) => {
  event.preventDefault()
  callback()
})

let starting, agents, settings, main
let closing = false
function reveal() {
  if (closing || !main || main.isDestroyed()) return
  if (main.isMinimized()) main.restore()
  main.show()
  main.focus()
}
async function explain() {
  console.error('VibeOne Personal unavailable. Check the package, private directory and port 4331.')
  if (app.commandLine.hasSwitch('quiet-startup-errors')) return
  await app.whenReady()
  const zh = app.getLocale().startsWith('zh')
  await dialog.showMessageBox({
    type: 'error',
    title: 'VibeOne',
    message: zh ? '无法启动个人工作区' : 'Unable to open the personal workspace',
    detail: zh
      ? '请检查 4331 端口占用、应用完整性与私有目录权限。关闭其他个人窗口后重试。'
      : 'Check port 4331, installation and private directory permissions. Close other personal windows and try again.',
    buttons: [zh ? '退出' : 'Quit'],
    noLink: true,
  })
}
async function shutdown(failed = false) {
  if (closing) return
  closing = true
  // Revoke the current grant without waiting for installer cleanup. Both
  // operations must finish before releasing the Host or the application.
  const cleanup = Promise.allSettled([
    (async () => settings?.close())(),
    (async () => agents?.stop())(),
  ])
  try {
    if (main && !main.isDestroyed()) main.destroy()
  } catch {
    failed = true
  }
  if ((await cleanup).some((item) => item.status === 'rejected')) failed = true
  try {
    const host = await starting
    await host?.stop()
  } catch {
    failed = true
  }
  if (failed) await explain().catch(() => {})
  app.exit(failed ? 1 : 0)
}
const quit = () => void shutdown()
const fatal = () => void shutdown(true)

async function run() {
  if (
    process.platform !== 'darwin' ||
    !app.isPackaged ||
    [
      'no-sandbox',
      'disable-web-security',
      'host-resolver-rules',
      'proxy-server',
      'proxy-pac-url',
    ].some((flag) => app.commandLine.hasSwitch(flag))
  )
    throw Error()
  const search = process.env.PATH
  const home = process.env.HOME
  // CLI discovery is the only consumer of the original search path. An app
  // started in Terminal must not leak shell secrets or remote settings.
  for (const name of Object.keys(process.env)) delete process.env[name]
  const config = prepare(home, join(process.resourcesPath, 'personal'))
  const { data, profile, resource } = config
  Object.assign(process.env, {
    HOME: config.home,
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
    LANG: 'en_US.UTF-8',
  })
  app.setPath('userData', profile)
  app.setPath('sessionData', profile)
  if (!app.requestSingleInstanceLock()) return app.exit(0)
  app.on('activate', reveal)
  app.on('second-instance', reveal)
  app.on('before-quit', (event) => {
    event.preventDefault()
    quit()
  })
  app.on('window-all-closed', quit)
  await app.whenReady()
  if (closing) return
  Menu.setApplicationMenu(personalMenu(app, Menu))
  const host = await (starting = launchHost(config, fatal))
  if (closing) return
  const isolated = session.fromPartition('personal-' + randomUUID(), { cache: false })
  await isolated.setProxy({ mode: 'direct' })
  if (closing) return
  restrictSession(isolated, origin, { alive: host.alive, helper: -1 })
  isolated.registerPreloadScript({
    type: 'frame',
    filePath: join(app.getAppPath(), 'quick', 'bridge.cjs'),
  })
  const icon = nativeImage.createFromPath(join(app.getAppPath(), 'vibeone.png'))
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
  const { window, page } = await openTools(options, origin, isolated, { managed: true })
  if (closing) return
  main = window
  main.on('closed', quit)
  page.on('render-process-gone', fatal)
  isolated.webRequest.onBeforeSendHeaders((details, callback) => {
    callback(closing ? { cancel: true } : host.authorize(page, details))
  })
  const refresh = () => {
    if (closing || main.isDestroyed()) return
    const active = agents?.status()
    main.setTitle(active?.edit ? 'VibeOne · AI 可写 · ' + active.project : 'VibeOne')
    if (!page.isDestroyed()) page.send('vo:personal:refresh')
  }
  agents = supervisor({
    home: config.home,
    data,
    resource,
    utility: utilityProcess,
    host,
    resolveWorker,
    changed: () => {
      refresh()
      settings?.changed?.()
    },
    fatal,
  })
  settings = createPanel({
    parent: main,
    refresh,
    data,
    resource,
    agents,
    detect: detector(config.home, search),
    projects: host.projects,
  })
  bindSettings(page, settings, quit)
  const deadline = setTimeout(fatal, 15000)
  try {
    await page.loadURL(origin + '/')
  } finally {
    clearTimeout(deadline)
  }
  if (closing || !host.alive()) return
  main.show()
  await settings.open('VO')
}

// Do not top-level await app.whenReady() in Electron's ESM entry point.
void run().catch(fatal)
