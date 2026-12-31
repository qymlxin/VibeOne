import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { lstatSync, realpathSync } from 'node:fs'
import { basename, isAbsolute, join, resolve } from 'node:path'
import { preferences, restrictSession } from '../policy.mjs'
import { openState, privateDirectory } from './state.mjs'

const require = createRequire(import.meta.url)
const address = '127.0.0.1:4331'
const origin = 'http://' + address
const health = origin + '/healthz'
const channel = 'vo:private-settings:'
function check(value) {
  if (!value) throw Error('Personal startup failed')
}

function paths(app) {
  const home = process.env.HOME
  check(home && isAbsolute(home))
  const data = join(realpathSync(home), 'VibeOne-personal-v1')
  const profile = join(data, 'desktop-local')
  privateDirectory(profile)
  check(realpathSync(app.getPath('userData')) === profile)
  const runtime = resolve(process.resourcesPath, '../../..')
  const host = join(runtime, 'vibeone-local')
  const web = join(runtime, 'web')
  check(basename(runtime) === 'runtime' && realpathSync(runtime) === runtime)
  check(
    realpathSync(process.execPath) === join(runtime, 'VibeOne.app', 'Contents', 'MacOS', 'VibeOne'),
  )
  return { data, host, web }
}

function timeout(work, ms = 8000) {
  let timer
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Error('Timeout')), ms)
  })
  return Promise.race([work, limit]).finally(() => clearTimeout(timer))
}

// Only this child's pipe and stderr can establish the launch. It first
// validates the personal directory, binds the port, then announces readiness.
async function launch({ host, data, web }, fatal) {
  privateDirectory(data)
  check(realpathSync(host) === host && realpathSync(web) === web)
  const binary = lstatSync(host)
  check(binary.isFile() && binary.nlink === 1 && (binary.mode & 0o022) === 0)
  check(lstatSync(web).isDirectory() && lstatSync(join(web, 'index.html')).isFile())
  const child = spawn(host, ['serve', data, '--until-stdin-closes'], {
    env: { CHAT_LISTEN: address, CHAT_WEB: web },
    stdio: ['pipe', 'ignore', 'pipe'],
  })
  const closed = new Promise((resolve) => child.once('close', resolve))
  let stopping = false
  const running = () => child.exitCode === null && child.signalCode === null
  const alive = () => !stopping && running()
  const stop = async () => {
    stopping = true
    child.stdin.end()
    try {
      check((await timeout(closed, 5000)) === 0)
    } catch {
      if (running()) child.kill('SIGKILL')
      await closed
      throw Error('Bundled Host did not stop cleanly')
    }
  }
  child.stdin.on('error', () => {})
  try {
    await timeout(
      new Promise((resolve, reject) => {
        let message = ''
        child.once('error', reject)
        child.once('exit', reject)
        const observe = (chunk) => {
          message += chunk.toString()
          if (message.length > 1024) return reject(Error())
          if (!message.includes('\n')) return
          if (message.split('\n')[0] !== 'VibeOne local Host listening on ' + address)
            return reject(Error())
          child.stderr.off('data', observe)
          child.stderr.resume()
          resolve()
        }
        child.stderr.on('data', observe)
      }),
    )
    check(alive())
    child.once('exit', () => {
      if (!stopping) fatal()
    })
    return { alive, stop }
  } catch {
    await stop().catch(() => {})
    throw Error('Bundled Host startup failed')
  }
}

// Scope responses to the helper WebContents, the main frame and the one
// script-free JSON document. The network chat page receives no new channel.
function exchange(page, name, data) {
  check(!page.isDestroyed() && page.getURL() === health)
  const key = channel + name
  return timeout(
    new Promise((resolve, reject) => {
      page.ipc.once(key, (event, result) => {
        if (
          !page.isDestroyed() &&
          event.sender === page &&
          event.senderFrame === page.mainFrame &&
          event.senderFrame.url === health &&
          result
        )
          resolve(result)
        else reject(Error('Invalid storage response'))
      })
      page.send(key, data)
    }),
  ).finally(() => page.ipc.removeAllListeners(key))
}

// Both local web modes use their own nonpersistent session and an ordinary Host.
// Only an explicitly retained session creates the offline storage helper.
export async function startWeb(isolated, config, { keep, fatal }, native = require('electron')) {
  const { app, WebContentsView } = native
  check(
    app.isPackaged &&
      !isolated.isPersistent() &&
      typeof keep === 'boolean' &&
      typeof fatal === 'function',
  )
  const host = await launch(config, fatal)
  let view, state, page, closing
  let ready = false,
    failed = false
  const invalidate = () => {
    failed = true
  }
  const valid = () => !failed && host.alive()
  async function cleanup() {
    try {
      page?.off('render-process-gone', invalidate)
      if (view && !view.webContents.isDestroyed()) view.webContents.close()
    } finally {
      await host.stop()
    }
  }
  async function end() {
    try {
      if (keep) {
        check(ready && valid())
        const next = await exchange(view.webContents, 'capture')
        check(valid())
        state.save(next)
      }
    } finally {
      await cleanup()
    }
  }
  try {
    if (keep) {
      view = new WebContentsView({
        webPreferences: {
          ...preferences,
          session: isolated,
          preload: join(app.getAppPath(), 'personal', 'storage.cjs'),
        },
      })
      view.webContents.once('render-process-gone', invalidate)
    }
    const helper = view?.webContents
    restrictSession(isolated, origin, { helper: helper?.id ?? -1, alive: valid })
    if (keep) {
      await timeout(helper.loadURL(health))
      check(valid() && (await exchange(helper, 'check')) === true)
      state = openState(config.data)
      check((await exchange(helper, 'restore', state.data)) === true)
    }
    check(valid())
    return {
      attach(chat) {
        check(!page && !closing && chat.session === isolated && valid())
        page = chat
        page.once('render-process-gone', invalidate)
      },
      loaded() {
        check(page && !closing && valid())
        ready = true
      },
      stop() {
        return (closing ??= end())
      },
    }
  } catch {
    await cleanup()
    throw Error('Local web startup failed')
  }
}

// Compatibility for the independent workspace launched by the manual archive.
export async function startPersonal(isolated, requested) {
  const { app } = require('electron')
  check(process.platform === 'darwin' && app.isPackaged && requested === origin)
  const web = await startWeb(isolated, paths(app), {
    keep: true,
    fatal() {
      console.error('本机 Host 已退出，本次更改未保存。Local Host exited before save.')
      app.exit(1)
    },
  })
  let closing = false
  app.on('will-quit', (event) => {
    event.preventDefault()
    if (closing) return
    closing = true
    void web.stop().then(
      () => app.exit(0),
      () => {
        console.error(
          '本机数据未能正常保存或关闭，请检查保留文件。Check personal data and Host shutdown.',
        )
        app.exit(1)
      },
    )
  })
  return web
}
