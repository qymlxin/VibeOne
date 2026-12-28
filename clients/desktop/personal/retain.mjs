import { app, WebContentsView } from 'electron'
import { spawn } from 'node:child_process'
import { lstatSync, realpathSync } from 'node:fs'
import { basename, isAbsolute, join, resolve } from 'node:path'
import { preferences, restrictSession } from '../policy.mjs'
import { openState, privateDirectory } from './state.mjs'

const address = '127.0.0.1:4331'
const origin = 'http://' + address
const health = origin + '/healthz'
const channel = 'vo:private-settings:'
function check(value) {
  if (!value) throw Error('Personal startup failed')
}

function paths() {
  const home = process.env.HOME
  check(home && isAbsolute(home))
  const data = join(realpathSync(home), 'VibeOne-personal-v1')
  const profile = join(data, 'desktop-local')
  privateDirectory(data)
  privateDirectory(profile)
  check(realpathSync(app.getPath('userData')) === profile)
  const runtime = resolve(process.resourcesPath, '../../..')
  const host = join(runtime, 'vibeone-local')
  const web = join(runtime, 'web')
  check(basename(runtime) === 'runtime' && realpathSync(runtime) === runtime)
  check(
    realpathSync(process.execPath) === join(runtime, 'VibeOne.app', 'Contents', 'MacOS', 'VibeOne'),
  )
  const binary = lstatSync(host)
  check(binary.isFile() && binary.nlink === 1 && (binary.mode & 0o022) === 0)
  check(lstatSync(web).isDirectory() && lstatSync(join(web, 'index.html')).isFile())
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
async function launch({ host, data, web }) {
  const child = spawn(host, ['serve', data, '--until-stdin-closes'], {
    env: { CHAT_LISTEN: address, CHAT_WEB: web },
    stdio: ['pipe', 'ignore', 'pipe'],
  })
  const closed = new Promise((resolve) => child.once('close', resolve))
  const alive = () => child.exitCode === null && child.signalCode === null && !child.killed
  let stopping = false
  const stop = async () => {
    stopping = true
    child.stdin.end()
    const status = await timeout(closed, 5000).catch(() => {
      if (alive()) child.kill('SIGTERM')
      return null
    })
    check(status === 0)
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
      if (!stopping) {
        console.error('本机 Host 已退出，本次更改未保存。Local Host exited before save.')
        app.exit(1)
      }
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

export async function startPersonal(isolated, requested) {
  check(
    process.platform === 'darwin' &&
      app.isPackaged &&
      requested === origin &&
      !isolated.isPersistent(),
  )
  const config = paths()
  const host = await launch(config)
  let ready = false,
    failed = false,
    closing = false
  try {
    const view = new WebContentsView({
      webPreferences: {
        ...preferences,
        session: isolated,
        preload: join(app.getAppPath(), 'personal', 'storage.cjs'),
      },
    })
    const helper = view.webContents
    const invalidate = () => {
      failed = true
    }
    helper.on('render-process-gone', invalidate)
    restrictSession(isolated, origin, { helper: helper.id, alive: host.alive })
    await timeout(helper.loadURL(health))
    check(host.alive() && (await exchange(helper, 'check')) === true)
    const state = openState(config.data)
    check((await exchange(helper, 'restore', state.data)) === true)
    check(host.alive() && !failed)
    async function end() {
      try {
        check(ready && !failed && host.alive())
        const next = await exchange(helper, 'capture')
        check(!failed && host.alive())
        state.save(next)
      } finally {
        if (!view.webContents.isDestroyed()) view.webContents.close()
        await host.stop()
      }
    }
    app.on('will-quit', (event) => {
      event.preventDefault()
      if (closing) return
      closing = true
      void end().then(
        () => app.exit(0),
        () => {
          console.error(
            '本机数据未能正常保存或关闭，请检查保留文件。Check personal data and Host shutdown.',
          )
          app.exit(1)
        },
      )
    })
    return {
      attach(page) {
        page.on('render-process-gone', invalidate)
      },
      loaded() {
        check(!failed && host.alive() && !closing)
        ready = true
      },
    }
  } catch {
    await host.stop().catch(() => {})
    throw Error('Local storage startup failed')
  }
}
