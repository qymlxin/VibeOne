// Exercise the exact archive with a synthetic macOS profile. No chat turn is
// sent and neither the user's CLI nor any provider sign-in gets probed here.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { createServer as tcp } from 'node:net'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { extractFile, listPackage } from '@electron/asar'
import { _electron } from 'playwright'
import { checkKit } from '../../../scripts/chat-catalog-kit.mjs'
import { runnerInventory, tree } from './integrity.mjs'

const base = fileURLToPath(new URL('../', import.meta.url))
const dist = join(base, 'dist'),
  zip = 'VibeOne-personal-mac.zip'
const lab = await realpath(await mkdtemp(join(tmpdir(), 'vo-standalone-')))
const home = join(lab, 'Private User')
const launch = join(lab, 'VibeOne.app/Contents')
const exe = join(launch, 'MacOS/VibeOne')
const data = join(home, 'VibeOne-personal-v1')
const origin = 'http://127.0.0.1:4331'
const picker = 'vo-local://connection/index.html'
const setup = 'vo-local://setup/index.html'
const marker = join(home, 'unexpected-execution')
const synthetic = 'sk-ant-' + 'api03-' + randomUUID()
const env = {
  HOME: home,
  TMPDIR: home,
  LANG: 'en_US.UTF-8',
  PATH: '/usr/bin:/bin',
  CHAT_ORIGIN: 'https://unused.invalid',
  CHAT_LISTEN: '0.0.0.0:5656',
  CHAT_PROJECT: 'invalid',
  CHAT_WEB: lab,
  CHAT_STATE: lab,
  CHAT_NODE: randomUUID(),
  CODEX_HOME: join(home, 'unused-codex'),
  VIBEONE_TOOLS: '0',
  ANTHROPIC_API_KEY: synthetic,
  OPENAI_API_KEY: randomUUID(),
}
const buttons = (page, name) => page.getByRole('button', { name, exact: true }).first()
let desktop
const pages = () => desktop.context().pages()
const errors = []
async function pageAt(url) {
  for (let i = 0; i < 200; i++) {
    const page = pages().find((p) => p.url() === url && !p.isClosed())
    if (page) {
      page.setDefaultTimeout(12000)
      page.on('pageerror', (e) => errors.push(e.name))
      return page
    }
    await delay(70)
  }
  throw Error('Expected packaged view did not open: ' + url)
}
async function checkArchive() {
  execFileSync('/usr/bin/shasum', ['-a', '256', '-c', zip + '.sha256'], {
    cwd: dist,
    stdio: 'inherit',
  })
  execFileSync('/usr/bin/ditto', ['-x', '-k', join(dist, zip), lab])
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', join(lab, 'VibeOne.app')])
  const read = (key) =>
    execFileSync(
      '/usr/bin/plutil',
      ['-extract', key, 'raw', '-o', '-', join(launch, 'Info.plist')],
      { encoding: 'utf8' },
    ).trim()
  const version = JSON.parse(readFileSync(join(base, 'package.json'))).version
  assert.equal(read('CFBundleShortVersionString'), version)
  assert.equal(read('CFBundleIdentifier'), 'org.vibeone.personal.desktop')
  const resources = join(launch, 'Resources'),
    personal = join(resources, 'personal')
  assert.ok(
    readFileSync(join(resources, read('CFBundleIconFile'))).equals(
      readFileSync(join(dist, 'vibeone.icns')),
    ),
  )
  const app = join(resources, 'app.asar')
  assert.equal(JSON.parse(extractFile(app, 'package.json')).main, 'quick/entry.mjs')
  const book = JSON.parse(extractFile(app, 'quick/release.json'))
  assert.deepEqual(Object.keys(book).sort(), ['base', 'scratch'])
  assert.deepEqual(await runnerInventory(join(personal, 'runner')), book.base)
  await tree(join(personal, 'empty-repository'), book.scratch)
  assert.equal(existsSync(join(personal, 'optional')), false)
  await checkKit(join(personal, 'web'), 'personal')
  const paths = listPackage(app)
  assert.ok(paths.includes('/quick/connection.cjs'))
  assert.ok(paths.includes('/quick/view/connection.html'))
  assert.deepEqual(paths.filter((name) => name.startsWith('/personal/')).sort(), [
    '/personal/retain.mjs',
    '/personal/state.mjs',
    '/personal/storage.cjs',
  ])
  assert.ok(paths.every((name) => !name.includes('.test.') && !name.includes('/installer/')))
  const ordinary = join(
    dist,
    'workspace',
    'VibeOne-darwin-' + process.arch,
    'VibeOne.app/Contents/Resources',
  )
  assert.ok(!listPackage(join(ordinary, 'app.asar')).some((name) => name.startsWith('/quick')))
  assert.ok(!existsSync(join(ordinary, 'personal')))
  console.log('Archive inventory, version, brand and separate build identities verified')
}
async function launchPicker() {
  desktop = await _electron.launch({
    executablePath: exe,
    args: ['--quiet-startup-errors'],
    chromiumSandbox: true,
    env,
  })
  assert.equal(
    await desktop.evaluate(({ app }) => app.getPath('userData')),
    join(home, 'Library/Application Support/VibeOne Desktop'),
  )
  const page = await pageAt(picker)
  await page.locator('#connect:enabled').waitFor()
  assert.deepEqual(
    await page.evaluate(() => [
      Object.keys(window.vibeoneConnection).sort(),
      !!window.localAgents,
      !!window.vibeonePersonal,
      !!window.require,
    ]),
    [['cancel', 'current', 'select'], false, false, false],
  )
  assert.equal(await page.locator('#local').getAttribute('aria-pressed'), 'true')
  return page
}
async function select(page) {
  await closedView(page, () => page.locator('#connect').click())
}
async function switcher() {
  await desktop.evaluate(({ Menu }) => {
    const item = Menu.getApplicationMenu().getMenuItemById('switch-connection')
    item.click()
  })
  const page = await pageAt(picker)
  await page.locator('#previous').waitFor()
  return page
}
async function start() {
  const page = await launchPicker()
  await select(page)
  return localViews()
}
async function localViews() {
  const panel = await pageAt(setup),
    chat = await pageAt(origin + '/')
  await panel.locator('#refresh:enabled').waitFor()
  await chat.locator('header').waitFor()
  assert.equal(await chat.locator('input[name=key]').count(), 0)
  assert.deepEqual(await chat.evaluate(() => Object.keys(window.vibeonePersonal).sort()), [
    'open',
    'quit',
  ])
  assert.ok(
    await chat.evaluate(() => !window.localAgents && !window.vibeoneConnection && !window.require),
  )
  assert.ok(
    await panel.evaluate(
      () => !window.vibeonePersonal && !window.vibeoneConnection && !window.require,
    ),
  )
  const foreign = await fetch(origin + '/v1/me', {
    headers: { Authorization: 'Bearer vo-personal-window' },
  })
  assert.equal(foreign.status, 401)
  const exposed = await chat.evaluate(async () => {
    try {
      await fetch('/v1/projects/VO/devices', {
        headers: { Authorization: 'Bearer vo-personal-window' },
      })
      return true
    } catch {
      return false
    }
  })
  assert.equal(exposed, false)
  assert.equal(
    await panel.evaluate(async (address) => {
      try {
        await fetch(address + '/healthz')
        return true
      } catch {
        return false
      }
    }, origin),
    false,
  )
  return { chat, panel }
}
async function waitForEngines(page, expected) {
  await page.waitForFunction(
    async (ids) => {
      try {
        const response = await fetch('/v1/projects/VO/space', {
          headers: { Authorization: 'Bearer vo-personal-window' },
        })
        return response.ok && (await response.json()).engines.join(',') === ids
      } catch {
        return false
      }
    },
    expected.join(','),
    { timeout: 16000 },
  )
}
async function reopen(chat) {
  await buttons(chat, '本机智能体').click()
  const panel = await pageAt(setup)
  await panel.locator('#enable:enabled').waitFor()
  return panel
}
async function closedView(panel, action) {
  // The modal closes on Escape keydown. Playwright can lose the target
  // before keyup. Still require the actual close event and a live main page.
  await Promise.all([
    panel.waitForEvent('close', { timeout: 19000 }),
    action().catch((error) => {
      if (
        !/^(keyboard\.press|locator\.click): Target page, context or browser has been closed/.test(
          error.message,
        )
      )
        throw error
    }),
  ])
}
async function closed(panel, action) {
  await closedView(panel, action)
  assert.ok(pages().some((p) => !p.isClosed() && p.url() === origin + '/'))
}
async function close() {
  const current = desktop
  desktop = undefined
  if (current) await current.close()
}
async function checkWriteActivation(chat, panel) {
  const checkout = join(lab, 'Reviewed project')
  execFileSync(
    '/usr/bin/git',
    ['init', '--quiet', '--template=', '--initial-branch=main', checkout],
    {
      cwd: lab,
      env: {
        HOME: home,
        PATH: '/usr/bin:/bin',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
      },
    },
  )
  const marked = () =>
    desktop.evaluate(({ BaseWindow }) =>
      BaseWindow.getAllWindows().some((window) => window.getTitle() === 'VibeOne · AI 可写 · VO'),
    )
  assert.equal(await marked(), false)
  assert.equal(await panel.locator('#write').count(), 0)
  // Only substitute native choices in the disposable test process. The
  // offline preload, supervisor, Rust grant and SDK imports remain real.
  await desktop.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
    let asked = 0
    dialog.showMessageBox = async (parent, options) => {
      if (
        !parent.isVisible() ||
        options.type !== 'warning' ||
        options.defaultId !== 0 ||
        options.cancelId !== 0 ||
        options.buttons[0] !== '取消' ||
        options.buttons[1] !== '允许本次修改' ||
        !options.detail.includes(path) ||
        !options.detail.includes('（VO）') ||
        !options.detail.includes('Codex') ||
        !options.detail.includes('删除') ||
        options.detail.includes('Claude') ||
        options.detail.includes('sk-ant-')
      )
        throw Error('unexpected confirmation')
      return { response: asked++ === 0 ? 0 : 1 }
    }
  }, checkout)
  await panel.locator('#choose').click()
  const write = panel.locator('#write')
  await write.waitFor()
  assert.ok(!(await write.isChecked()))
  await write.check()
  await buttons(panel, '核对写入权限').click()
  await panel.getByText(/已取消写入授权/).waitFor()
  assert.ok(!(await write.isChecked()))
  assert.equal(await marked(), false)
  await waitForEngines(chat, [])
  await write.check()
  await closed(panel, () => buttons(panel, '核对写入权限').click())
  await waitForEngines(chat, ['codex'])
  assert.ok(await marked())
  const status = await reopen(chat)
  await status.getByText('本次可修改代码', { exact: true }).waitFor()
  assert.equal(await status.locator('#folder').textContent(), checkout)
  assert.equal(await status.locator('#write').count(), 0)
  await buttons(status, '停用智能体').click()
  await status.getByText('专用空白目录').waitFor()
  await waitForEngines(chat, [])
  assert.equal(await status.locator('#write').count(), 0)
  assert.equal(await marked(), false)
  console.log('Native cancel, fresh confirmation, scoped worker, title and revocation verified')
  return status
}
async function checkQuickstart() {
  const bin = join(home, '.node/node_global/bin')
  await mkdir(bin, { recursive: true })
  const codex = join(bin, 'codex'),
    claude = join(bin, 'claude')
  await writeFile(codex, '#!/bin/sh\ntouch "$HOME/unexpected-execution"\nexit 1\n', { mode: 0o700 })
  await symlink(codex, claude)
  const { chat, panel } = await start()
  assert.equal(await panel.getByText('已检测到', { exact: true }).count(), 2)
  await waitForEngines(chat, [])
  await closed(panel, () => panel.keyboard.press('Escape'))
  const planTitle = '随项目保留的需求'
  await buttons(chat, '需求空间').click()
  await buttons(chat, '新建需求').click()
  await chat.getByLabel('需求标题').fill(planTitle)
  await chat.getByLabel('来源或工单').fill('VO-128')
  await buttons(chat, '保存需求').click()
  await chat.locator('.req-head').filter({ hasText: planTitle }).waitFor()
  await chat.keyboard.press('Escape')
  await buttons(chat, '新建对话').click()
  await chat.getByRole('dialog').locator('input:not([type=checkbox])').fill('独立启动检查')
  await buttons(chat, '创建对话').click()
  const field = chat.locator('.box textarea')
  await field.fill('未发送的合成草稿')
  assert.ok(await buttons(chat, '发送').isDisabled())
  const second = await reopen(chat)
  const invalid = join(lab, 'invalid')
  await mkdir(invalid)
  await desktop.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, invalid)
  await second.locator('#choose').click()
  await buttons(second, '恢复空白').waitFor()
  await second.locator('#enable').click()
  await second.getByText(/目录不可用/).waitFor()
  await buttons(second, '恢复空白').click()
  await second.getByText('专用空白目录').waitFor()
  await chat.evaluate(() => {
    window.addEventListener(
      'vo:personal:refresh',
      (event) => {
        window.refreshed = event instanceof Event && !('detail' in event)
      },
      { once: true },
    )
  })
  await closed(second, () => second.locator('#enable').click())
  await chat.waitForFunction(() => window.refreshed === true)
  await waitForEngines(chat, ['codex'])
  await chat.locator('[aria-label="发送"]:enabled').waitFor()
  assert.equal(await field.inputValue(), '未发送的合成草稿')
  await field.fill('')
  const readOnly = await reopen(chat)
  await readOnly.getByText('本次只读', { exact: true }).waitFor()
  await buttons(readOnly, '停用智能体').click()
  await readOnly.getByText('选择智能体').waitFor()
  await waitForEngines(chat, [])
  const status = await checkWriteActivation(chat, readOnly)
  await status.locator('#expand').click()
  await status.locator('#key').waitFor()
  {
    const field = status.locator('#key')
    assert.equal(await field.inputValue(), '')
    await field.fill(synthetic)
    await closed(status, () => status.locator('#enable').click())
    await waitForEngines(chat, ['codex', 'claude'])
    const again = await reopen(chat)
    assert.equal(await again.locator('input[type=password]').count(), 0)
    assert.ok(!(await again.locator('body').innerText()).includes(synthetic))
    await buttons(again, '停用智能体').click()
    await again.getByText('选择智能体').waitFor()
    await again.locator('#expand').click()
    await again.locator('#key').waitFor()
    assert.equal(await again.locator('#key').inputValue(), '')
    await again.locator('#codex').uncheck()
    await again.locator('#key').fill(synthetic)
    await closed(again, () => again.locator('#enable').click())
    await waitForEngines(chat, ['claude'])
    // A Claude-only grant must not open a new Codex conversation by default.
    // Wait for the scoped refresh and keep the existing conversation intact.
    await chat
      .locator('.foot')
      .getByText(/尚未连接/)
      .waitFor()
    await chat.locator('button[aria-label="新建对话"]').click()
    const member = chat.getByRole('dialog', { name: '新建对话' })
    assert.equal(await member.getByLabel('执行引擎').inputValue(), 'claude')
    await buttons(member, '架构师').click()
    await buttons(member, '创建并选择成员').click()
    await member.getByText('首位 · Claude Code').waitFor()
    await chat.keyboard.press('Escape')
    await chat.locator('header').getByText('独立启动检查', { exact: true }).waitFor()
    const stopped = await reopen(chat)
    await buttons(stopped, '停用智能体').click()
    await stopped.getByText('选择智能体').waitFor()
    assert.equal(existsSync(join(data, 'quick-claude-v1')), false)
    await roundTrip(chat, stopped)
    console.log('Both SDK imports, read-only grants, transient key and stop verified')
  }
  await close()
  await unlink(claude)
  await unlink(codex)
  const next = await start()
  await waitForEngines(next.chat, [])
  assert.equal(await next.panel.locator('#write').count(), 0)
  await next.chat.locator('header').getByText('独立启动检查', { exact: true }).waitFor()
  assert.equal(await next.chat.locator('.box textarea').inputValue(), '')
  // A developer Mac may also have a system-wide installation. Never execute
  // it. The empty case is covered deterministically in verify-setup.
  const missing = next.panel.locator('#install-codex')
  if (await missing.count()) {
    assert.ok(await next.panel.locator('#enable').isDisabled())
    await desktop.evaluate(({ shell }) => {
      shell.openExternal = async (url) => {
        globalThis.opened = url
      }
    })
    await missing.click()
    await next.panel.locator('#refresh:enabled').waitFor()
    assert.equal(
      await desktop.evaluate(() => globalThis.opened),
      'https://developers.openai.com/codex/cli/',
    )
  }
  await writeFile(codex, '#!/bin/sh\ntouch "$HOME/unexpected-execution"\nexit 1\n', { mode: 0o700 })
  await next.panel.locator('#refresh').click()
  await next.panel.locator('#enable:enabled').waitFor()
  await next.panel.locator('#paths').click()
  await next.panel.getByText(codex, { exact: true }).waitFor()
  await closed(next.panel, () => next.panel.locator('#enable').click())
  await waitForEngines(next.chat, ['codex'])
  await buttons(next.chat, '需求空间').click()
  await next.chat.locator('.req-head').filter({ hasText: planTitle }).waitFor()
  assert.equal(await next.chat.locator('.req-item').count(), 1)
  await next.chat.keyboard.press('Escape')
  await close()
  assert.deepEqual(errors, [])
  assert.equal(existsSync(marker), false)
  assert.equal(existsSync(env.CODEX_HOME), false)
  assert.equal(readFileSync(join(data, 'chat.sqlite')).includes(synthetic), false)
  console.log(
    'Clean launch, private bridge, scoped worker, reconnect and restart verified with zero model requests',
  )
}
const shot = async (page, name) => {
  if (process.env.VO_PANEL_IMAGES)
    await page.screenshot({ path: join(process.env.VO_PANEL_IMAGES, name + '.png') })
}
async function switchToRemote(page, address) {
  await page.locator('#remote').click()
  await page.locator('#address').fill(address)
  await select(page)
  const remote = await pageAt(address + '/')
  await remote.locator('h1').waitFor()
  assert.deepEqual(
    await remote.evaluate(() => [
      typeof window.vibeonePersonal,
      typeof window.vibeoneConnection,
      typeof window.localAgents,
      typeof window.require,
      typeof window.vibeonePanel,
    ]),
    ['undefined', 'undefined', 'undefined', 'undefined', 'object'],
  )
  assert.ok(
    !(await desktop.evaluate(
      ({ Menu }) => Menu.getApplicationMenu().getMenuItemById('open-browser') != null,
    )),
  )
  return remote
}
function dummy() {
  const seen = []
  let status = 200
  const server = createServer((req, res) => {
    seen.push({ path: req.url, privileged: !!(req.headers.authorization || req.headers.cookie) })
    res.writeHead(status, { 'Content-type': 'text/html' })
    res.end('<h1>Test server</h1>')
  })
  return {
    seen,
    status(value) {
      status = value
    },
    async start(port = 0) {
      server.listen(port, '127.0.0.1')
      await once(server, 'listening')
      return 'http://127.0.0.1:' + server.address().port
    },
    async stop() {
      if (!server.listening) return
      const ending = new Promise((resolve) => server.close(resolve))
      server.closeAllConnections()
      await ending
    },
  }
}
async function coldRemote() {
  // Deliberately reuse the local origin. A URL match must never activate
  // the desktop owner bridge or initialize the database.
  await mkdir(home, { recursive: true })
  const peer = dummy()
  const address = await peer.start(4331)
  try {
    const page = await launchPicker()
    await shot(page, 'launch')
    assert.equal(existsSync(data), false)
    assert.deepEqual(peer.seen, [])
    await page.locator('#remote').click()
    await shot(page, 'remote')
    await page.locator('#address').fill('https://user:secret@example.invalid')
    await page.locator('#connect').click()
    await page.locator('#connection-error').waitFor()
    assert.equal(await page.locator('#address').inputValue(), '')
    assert.deepEqual(peer.seen, [])
    peer.status(503)
    await page.locator('#address').fill(address)
    await page.locator('#connect').click()
    await page.getByText(/连接失败/).waitFor()
    assert.equal(existsSync(data), false)
    peer.status(200)
    const remote = await switchToRemote(page, address)
    await remote.evaluate(async () => {
      localStorage.setItem('temporary', 'remote')
      document.cookie = 'session=remote'
      await fetch('/v1/me')
    })
    const switching = await switcher()
    await shot(switching, 'switch')
    assert.match(await switching.locator('#previous').textContent(), /127\.0\.0\.1/)
    await closedView(switching, () => switching.locator('#cancel').click())
    assert.equal(await remote.evaluate(() => localStorage.getItem('temporary')), 'remote')
    const again = await switchToRemote(await switcher(), address)
    assert.ok(remote.isClosed())
    assert.deepEqual(
      await again.evaluate(() => [localStorage.getItem('temporary'), document.cookie]),
      [null, ''],
    )
    assert.equal(existsSync(data), false)
    assert.equal(
      peer.seen.filter((req) => req.path === '/').some((req) => req.privileged),
      false,
    )
    await close()
    assert.equal((await fetch(address)).status, 200)
    assert.ok(!existsSync(data))
    console.log(
      'Remote first launch, invalid address, failed connection, cancellation, fresh session and independent server verified',
    )
  } finally {
    await peer.stop()
  }
}
async function chooseWeb(page, keep) {
  await page.locator('#web').check()
  if (keep) {
    await page.locator('#remember').check()
    assert.equal(await page.locator('#connect').isEnabled(), false)
    await page.locator('#keep').fill('KEEP')
  }
  await select(page)
  const web = await pageAt(origin + '/')
  const field = web.locator('input[name=key]')
  await field.waitFor()
  assert.equal(await field.inputValue(), '')
  assert.ok(
    await web.evaluate(
      () =>
        !window.vibeonePersonal &&
        !window.localAgents &&
        !window.vibeoneConnection &&
        !window.require,
    ),
  )
  assert.ok(
    await desktop.evaluate(
      ({ Menu }) => Menu.getApplicationMenu().getMenuItemById('open-browser') != null,
    ),
  )
  return web
}
async function roundTrip(chat, panel) {
  await panel.locator('#choose').click()
  await panel.locator('#write').check()
  await closed(panel, () => buttons(panel, '核对写入权限').click())
  await waitForEngines(chat, ['codex'])
  const writable = () =>
    desktop.evaluate(({ BaseWindow }) =>
      BaseWindow.getAllWindows().some((win) => win.getTitle().includes('AI 可写')),
    )
  assert.ok(await writable())
  const cancel = await switcher()
  await closedView(cancel, () => cancel.keyboard.press('Escape'))
  assert.ok(await writable())
  await waitForEngines(chat, ['codex'])
  const peer = dummy()
  const address = await peer.start()
  try {
    const remote = await switchToRemote(await switcher(), address)
    assert.ok(chat.isClosed())
    assert.equal(await writable(), false)
    assert.ok(peer.seen.length && peer.seen.every((req) => !req.privileged))
    await assert.rejects(fetch(origin + '/healthz', { signal: AbortSignal.timeout(1500) }))
    const temp = await chooseWeb(await switcher(), false)
    assert.ok(remote.isClosed())
    await temp.evaluate(() => localStorage.setItem('vo:theme', 'light'))
    const saved = join(data, 'desktop-local-data.json')
    const persistent = await chooseWeb(await switcher(), true)
    assert.ok(temp.isClosed())
    assert.ok(!existsSync(saved))
    await persistent.evaluate(() => {
      localStorage.setItem('vo:theme', 'dark')
      localStorage.setItem('must-not-copy', 'synthetic')
    })
    const back = await switcher()
    assert.ok(!(await back.locator('#web').isChecked()))
    await select(back)
    const local = await localViews()
    await waitForEngines(local.chat, [])
    assert.ok(!(await writable()))
    assert.equal(await local.panel.locator('#write').count(), 0)
    assert.equal(await local.chat.evaluate(() => localStorage.getItem('must-not-copy')), null)
    const state = readFileSync(saved, 'utf8')
    assert.ok(!state.includes('must-not-copy'))
    assert.ok(state.includes('dark'))
    await closed(local.panel, () => local.panel.locator('#skip').click())
    const restored = await chooseWeb(await switcher(), true)
    assert.equal(await restored.evaluate(() => localStorage.getItem('vo:theme')), 'dark')
    assert.equal(await restored.evaluate(() => localStorage.getItem('must-not-copy')), null)
    assert.equal((await fetch(address)).status, 200)
    console.log(
      'Write grant cancellation and revocation, remote, temporary web, KEEP, local and restore in one Electron process verified',
    )
  } finally {
    await peer.stop()
  }
}

async function collision() {
  let contacts = 0
  const port = tcp((socket) => {
    contacts++
    socket.end()
  })
  port.listen(4331, '127.0.0.1')
  await once(port, 'listening')
  try {
    const page = await launchPicker()
    await page.locator('#connect').click()
    await page.getByText(/4331 端口/).waitFor()
    assert.equal(contacts, 0)
    assert.equal(await page.locator('#connect').isEnabled(), true)
    await close()
  } finally {
    await new Promise((resolve) => port.close(resolve))
  }
  console.log('No connection to a competing loopback server')
}
try {
  await checkArchive()
  await coldRemote()
  await checkQuickstart()
  await collision()
} finally {
  try {
    await close()
  } finally {
    await rm(lab, { recursive: true, force: true })
  }
}
