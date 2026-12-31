import { app, nativeTheme, session, utilityProcess } from 'electron'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { restrictSession } from '../policy.mjs'
import { startWeb } from '../personal/retain.mjs'
import { openTools } from '../tools/window.mjs'
import { bindSettings, origin } from './access.mjs'
import { detector } from './detect.mjs'
import { prepare, launchHost, toolProfile } from './lifecycle.mjs'
import { supervisor } from './supervisor.mjs'
import { createPanel } from './panel.mjs'
import { resolveWorker } from './components.mjs'

async function load(page, address, signal) {
  signal.throwIfAborted()
  let status, timer, abort
  const onNavigation = (_event, url, code) => {
    if (url === address + '/') status = code
  }
  const cancelled = new Promise((_, reject) => {
    abort = () => reject(Error('offline'))
    timer = setTimeout(abort, 15000)
    signal.addEventListener('abort', abort, { once: true })
  })
  page.once('did-navigate', onNavigation)
  try {
    await Promise.race([page.loadURL(address + '/'), cancelled])
    if (status !== 200) throw Error('offline')
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
    page.off('did-navigate', onNavigation)
  }
}

export async function openWorkspace({ home, search, icon }, target, signal, exit) {
  const { mode } = target
  const local = mode === 'local'
  const address = mode === 'remote' ? target.origin : origin
  const isolated = session.fromPartition('workspace-' + randomUUID(), { cache: false })
  const title = local
    ? 'VibeOne · 本机'
    : mode === 'web'
      ? 'VibeOne · 本机网页'
      : 'VibeOne · 远程 · ' + address
  let host, web, tools, agents, settings, stopping
  const fatal = () => {
    if (!stopping) exit(true)
  }
  const quit = () => {
    if (!stopping) exit(false)
  }

  async function cleanup() {
    // Stop accepting new work first. The web helper must remain alive until
    // the tools have drained and it has captured consented preferences.
    const drain = [settings?.close(), agents?.stop()]
    if (tools) {
      const { window, closed } = tools
      if (!window.isDestroyed()) window.destroy()
      drain.push(closed)
    }
    const first = await Promise.allSettled(drain)
    const second = await Promise.allSettled([host?.stop(), web?.stop()])
    const last = await Promise.allSettled([
      isolated.closeAllConnections(),
      isolated.clearStorageData(),
    ])
    if ([...first, ...second, ...last].some((result) => result.status === 'rejected'))
      throw Error('close')
  }
  const stop = () => (stopping ??= Promise.resolve().then(cleanup))
  try {
    // Do not initialize a database, discover agents, or register a personal
    // preload when the user chooses an independently managed Host.
    let config
    if (mode === 'remote') {
      restrictSession(isolated, address)
    } else {
      await isolated.setProxy({ mode: 'direct' })
      signal.throwIfAborted()
      config = prepare(home, join(process.resourcesPath, 'personal'))
      if (local) {
        host = await launchHost(config, fatal)
        restrictSession(isolated, origin, { alive: host.alive, helper: -1 })
        isolated.registerPreloadScript({
          type: 'frame',
          filePath: join(app.getAppPath(), 'quick', 'bridge.cjs'),
        })
      } else {
        web = await startWeb(isolated, config, { keep: target.keep, fatal })
      }
    }
    signal.throwIfAborted()
    const options = {
      title,
      width: 1280,
      height: 840,
      minWidth: 460,
      minHeight: 480,
      show: false,
      icon,
      autoHideMenuBar: true,
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#181818' : '#ffffff',
    }
    const profile = toolProfile(home, target, config)
    tools = await openTools(options, address, isolated, { managed: mode !== 'remote', profile })
    const { window, page } = tools
    window.once('closed', quit)
    page.once('render-process-gone', fatal)
    if (local) {
      isolated.webRequest.onBeforeSendHeaders((details, callback) => {
        callback(stopping ? { cancel: true } : host.authorize(page, details))
      })
      const refresh = () => {
        if (stopping || window.isDestroyed()) return
        const active = agents?.status()
        window.setTitle(active?.edit ? 'VibeOne · AI 可写 · ' + active.project : title)
        if (!page.isDestroyed()) page.send('vo:personal:refresh')
      }
      const { data, resource } = config
      agents = supervisor({
        home,
        data,
        resource,
        utility: utilityProcess,
        host,
        resolveWorker,
        changed: () => {
          refresh()
          settings?.changed()
        },
        fatal,
      })
      settings = createPanel({
        parent: window,
        refresh,
        data,
        resource,
        agents,
        detect: detector(home, search),
        projects: host.projects,
      })
      bindSettings(page, settings, quit)
    }
    web?.attach(page)
    await load(page, address, signal)
    signal.throwIfAborted()
    web?.loaded()
    if (host && !host.alive()) throw Error('offline')
    return {
      stop,
      suspend() {
        if (stopping || window.isDestroyed()) return false
        const child = window.getChildWindows()[0]
        if (child) {
          child.focus()
          return false
        }
        window.hide()
        return true
      },
      show(first = false) {
        if (stopping || window.isDestroyed()) return
        if (window.isMinimized()) window.restore()
        window.show()
        window.focus()
        if (first && settings) void settings.open('VO').catch(fatal)
      },
    }
  } catch (error) {
    await stop().catch(() => {})
    throw error
  }
}
