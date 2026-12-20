import { strict as assert } from 'node:assert'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import { _electron, chromium } from 'playwright'
import binary from 'electron'
import './icon.mjs'
import { launchOrigin } from './policy.mjs'

const root = fileURLToPath(new URL('./', import.meta.url))
const packaged = process.argv.includes('--packaged')
const live = process.argv.includes('--host')
const dir = join(root, 'dist', 'VibeOne-' + process.platform + '-' + process.arch)
const executablePath = packaged
  ? join(
      dir,
      process.platform === 'darwin'
        ? 'VibeOne.app/Contents/MacOS/VibeOne'
        : process.platform === 'win32'
          ? 'VibeOne.exe'
          : 'VibeOne',
    )
  : binary

// A minimal shared document hosted by this isolated test process. None of
// these helpers, test credentials or browser tools are packaged with the app.
async function fixture() {
  let document = 'empty'
  const server = createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store')
    if (request.url === '/') {
      response.setHeader('Content-Type', 'text/html; charset=utf-8')
      response.end(`<!doctype html><title>Fixture</title><input id="draft"><button id="send">Queue</button><p id="status"></p>
        <script>
          const status=document.querySelector('#status')
          const update=async()=>status.textContent=await (await fetch('/document')).text()
          document.querySelector('#send').onclick=async()=>{
            await fetch('/document',{method:'POST'})
            await update()
          }
          update()
        </script>`)
    } else if (request.url === '/document') {
      if (request.method === 'POST') document = 'queued'
      response.end(document)
    } else {
      response.writeHead(404)
      response.end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    origin: 'http://127.0.0.1:' + server.address().port,
    close() {
      server.closeAllConnections()
      server.close()
    },
  }
}

const scratch = mkdtempSync(join(tmpdir(), 'vibeone-window-'))
const target = live ? { origin: launchOrigin(process.env.CHAT_ORIGIN) } : await fixture()
const { origin } = target
let browser, desktop
let requestsOutsideHost = 0
const probe = createServer((_request, response) => {
  requestsOutsideHost++
  response.end()
})
const env = { HOME: scratch }
for (const key of [
  'PATH',
  'TMPDIR',
  'TEMP',
  'LANG',
  'DISPLAY',
  'WAYLAND_DISPLAY',
  'XDG_RUNTIME_DIR',
  'SystemRoot',
]) {
  if (process.env[key]) env[key] = process.env[key]
}
let phase = 'validate fixture'
try {
  if (!origin || !origin.startsWith('http://127.0.0.1:')) throw Error('Expected a loopback fixture')
  const key = live ? readFileSync(process.env.CHAT_VIEWER_FILE, 'utf8').trim() : ''
  async function verifyViewer() {
    const result = await fetch(origin + '/v1/me', {
      headers: { Authorization: 'Bearer ' + key },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    })
    const me = await result.json()
    assert.ok(result.ok && me.projects?.length && me.projects.every((p) => p.role === 'viewer'))
  }
  if (live) await verifyViewer()
  phase = 'launch browser'
  browser = await chromium.launch({
    channel: process.env.VIBEONE_BROWSER,
    env,
    chromiumSandbox: true,
  })
  const web = await browser.newPage({ viewport: { width: 1280, height: 840 } })
  await web.goto(origin)
  phase = 'launch Electron'
  desktop = await _electron.launch({
    executablePath,
    chromiumSandbox: true,
    args: ['--user-data-dir=' + join(scratch, 'profile'), ...(packaged ? [] : [root])],
    env: { ...env, CHAT_ORIGIN: origin },
    timeout: 20000,
  })
  const window = await desktop.firstWindow({ timeout: 10000 })
  window.setDefaultTimeout(8000)
  web.setDefaultTimeout(8000)
  phase = 'verify renderer isolation'
  await window.waitForURL(origin + '/')
  assert.ok(
    await desktop.evaluate(({ BrowserWindow }) => {
      const windows = BrowserWindow.getAllWindows()
      const { webContents } = windows[0]
      const prefs = webContents.getLastWebPreferences()
      return (
        windows.length === 1 &&
        prefs.sandbox &&
        prefs.contextIsolation &&
        !prefs.nodeIntegration &&
        !prefs.webviewTag &&
        !prefs.preload &&
        !webContents.session.isPersistent()
      )
    }),
  )
  assert.ok(
    await window.evaluate(
      () =>
        typeof require === 'undefined' &&
        typeof process === 'undefined' &&
        typeof Buffer === 'undefined',
    ),
  )
  if (live) {
    phase = 'read-only workbench login'
    for (const page of [window, web]) {
      await page.locator('input[name="key"]').fill(key)
      await page.getByRole('button', { name: '连接', exact: true }).click()
      await page.getByRole('button', { name: /^设置/ }).first().waitFor()
    }
  } else {
    phase = 'compare the two clients'
    await web.getByText('empty').waitFor()
    const draft = window.locator('#draft')
    await draft.fill('selected')
    await draft.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a')
    await draft.press('Backspace')
    assert.equal(await draft.inputValue(), '')
    await window.locator('#send').click()
    await window.getByText('queued').waitFor()
    await web.reload()
    await web.getByText('queued').waitFor()
  }
  phase = 'reject secondary windows and external navigation'
  probe.listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const other = 'http://127.0.0.1:' + probe.address().port
  await window.evaluate(async (url) => {
    await fetch(url, { mode: 'no-cors', credentials: 'omit' }).catch(() => {})
    globalThis.open(url, '_blank')
    location.assign(url)
  }, other)
  await wait(150)
  assert.equal(requestsOutsideHost, 0)
  assert.equal(desktop.windows().length, 1)
  assert.equal(window.url(), origin + '/')
  phase = 'close desktop without stopping the Host'
  const exited = desktop.waitForEvent('close', { timeout: 10000 })
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  await exited
  desktop = undefined
  if (live) {
    await verifyViewer()
    await web.getByRole('button', { name: /^设置/ }).first().click()
    await web.getByRole('button', { name: '断开连接' }).waitFor()
  } else {
    await web.reload()
    await web.getByText('queued').waitFor()
  }
  console.info(
    JSON.stringify({ packaged, live, renderer: 'sandbox', clients: 2, hostAfterClose: 'ok' }),
  )
} catch (error) {
  // Playwright call logs can contain input values in the read-only Host check.
  if (!live) throw error
  throw Error('Viewer check failed during ' + phase)
} finally {
  await desktop?.close().catch(() => {})
  await browser?.close()
  if (probe.listening) {
    probe.closeAllConnections()
    probe.close()
  }
  target.close?.()
  rmSync(scratch, { recursive: true, force: true, maxRetries: 3 })
}
