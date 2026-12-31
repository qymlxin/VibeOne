// Startup is always offline. Only the trusted picker can select a Host.
import { app, dialog, Menu, nativeImage, shell, protocol } from 'electron'
import { realpathSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { restrictContents } from '../policy.mjs'
import { isPreviewSession } from '../tools/browser.mjs'
import { origin, personalMenu } from './access.mjs'
import { shellProfile } from './lifecycle.mjs'
import { connections } from './connection.mjs'
import { selector } from './selector.mjs'
import { openWorkspace } from './workspace.mjs'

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

let controller, picker
let closing = false
function reveal() {
  if (closing) return
  if (picker) picker.show()
  else controller?.current()?.workspace.show()
}
async function explain() {
  console.error('VibeOne unavailable. Check the package and private directories.')
  if (app.commandLine.hasSwitch('quiet-startup-errors')) return
  await app.whenReady()
  const zh = app.getLocale().startsWith('zh')
  await dialog.showMessageBox({
    type: 'error',
    title: 'VibeOne',
    message: zh ? '无法打开工作区' : 'Unable to open the workspace',
    detail: zh
      ? '请检查应用完整性与私有目录权限，关闭其他窗口后重试。'
      : 'Check the installation and private directory permissions. Close other windows and try again.',
    buttons: [zh ? '退出' : 'Quit'],
    noLink: true,
  })
}
async function shutdown(failed = false) {
  if (closing) return
  closing = true
  picker?.dispose()
  try {
    await controller?.close()
  } catch {
    failed = true
  }
  if (failed) await explain().catch(() => {})
  app.exit(failed ? 1 : 0)
}
const quit = () => void shutdown()
const fatal = () => void shutdown(true)

function menu() {
  const current = controller.current()
  const browser =
    current?.target.mode === 'web'
      ? () => {
          if (!picker && !closing && controller.current() === current)
            void shell
              .openExternal(origin + '/')
              .catch(() => dialog.showErrorBox('VibeOne', origin))
        }
      : undefined
  Menu.setApplicationMenu(personalMenu(app, Menu, choose, browser))
}
function dismiss(selected) {
  picker = undefined
  if (closing) return
  const active = controller.current()
  if (!active) return quit()
  menu()
  active.workspace.show(selected)
}
function choose() {
  if (closing) return
  if (picker) return picker.show()
  const previous = controller.current()
  if (previous && !previous.workspace.suspend()) return
  try {
    picker = selector({
      current: () => controller.current()?.target,
      select: (request) => controller.change(request),
      dismiss,
      fatal,
    })
    void picker.open().catch(fatal)
  } catch {
    fatal()
  }
}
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
  if (!process.env.HOME || !isAbsolute(process.env.HOME)) throw Error()
  const home = realpathSync(process.env.HOME)
  // CLI discovery is the only consumer of the original search path. An app
  // started in Terminal must not leak shell secrets or remote settings.
  for (const name of Object.keys(process.env)) delete process.env[name]
  Object.assign(process.env, {
    HOME: home,
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
    LANG: 'en_US.UTF-8',
  })
  const profile = shellProfile(home)
  app.setPath('userData', profile)
  app.setPath('sessionData', profile)
  if (!app.requestSingleInstanceLock()) return app.exit(0)
  app.on('activate', reveal)
  app.on('second-instance', reveal)
  app.on('before-quit', (event) => {
    event.preventDefault()
    quit()
  })
  // The picker and started workspaces decide when a close means quit.
  app.on('window-all-closed', () => {})
  await app.whenReady()
  if (closing) return
  const icon = nativeImage.createFromPath(join(app.getAppPath(), 'vibeone.png'))
  if (!icon.isEmpty()) app.dock?.setIcon(icon)
  controller = connections(
    (target, signal, exit) => openWorkspace({ home, search, icon }, target, signal, exit),
    (failed) => void shutdown(failed),
  )
  menu()
  choose()
}

// Do not top-level await app.whenReady() in Electron's ESM entry point.
void run().catch(fatal)
