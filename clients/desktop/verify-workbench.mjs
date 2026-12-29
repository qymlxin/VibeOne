// Production React client and Rust Host with a fresh, disposable owner.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, rmSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { _electron } from 'playwright'
import binary from 'electron'

const base = fileURLToPath(new URL('./', import.meta.url))
const root = mkdtempSync(join(tmpdir(), 'vo-access-'))
const data = join(root, 'owner')
const project = join(root, 'local-project')
const personal = process.argv.includes('--manual-zip')
const runtime = join(root, 'VibeOne Personal/runtime')
const local = personal
  ? join(runtime, 'vibeone-local')
  : join(
      base,
      '../../crates/local-host/target',
      process.argv.includes('--release-host') ? 'release' : 'debug',
      'vibeone-local',
    )
const packaged = process.argv.includes('--packaged')
const executablePath = personal
  ? join(runtime, 'VibeOne.app/Contents/MacOS/VibeOne')
  : packaged
    ? join(
        base,
        'dist/workspace',
        'VibeOne-' + process.platform + '-' + process.arch,
        process.platform === 'darwin' ? 'VibeOne.app/Contents/MacOS/VibeOne' : 'VibeOne',
      )
    : binary
const port = createServer()
let host, desktop
try {
  if (personal) {
    if (!packaged || process.platform !== 'darwin')
      throw Error('Manual preview requires a packaged macOS build')
    const dist = join(base, 'dist')
    execFileSync('/usr/bin/shasum', ['-a', '256', '-c', 'VibeOne-manual-mac.zip.sha256'], {
      cwd: dist,
    })
    execFileSync('/usr/bin/ditto', ['-x', '-k', join(dist, 'VibeOne-manual-mac.zip'), root])
    execFileSync('/usr/bin/codesign', [
      '--verify',
      '--deep',
      '--strict',
      join(runtime, 'VibeOne.app'),
    ])
    const { checkKit } = await import('../../scripts/chat-catalog-kit.mjs')
    const contents = join(runtime, 'VibeOne.app/Contents')
    const icon = execFileSync(
      '/usr/bin/plutil',
      ['-extract', 'CFBundleIconFile', 'raw', '-o', '-', join(contents, 'Info.plist')],
      { encoding: 'utf8' },
    ).trim()
    assert.match(icon, /^[a-zA-Z0-9_-]+\.icns$/)
    assert.ok(
      readFileSync(join(base, 'dist/vibeone.icns')).equals(
        readFileSync(join(contents, 'Resources', icon)),
      ),
      'Manual archive must carry the approved brand mark',
    )
    await checkKit(join(runtime, 'web'), 'personal')
    await checkKit(join(base, '../../apps/web/chat/dist'))
  }
  mkdirSync(project)
  writeFileSync(join(project, 'readme.md'), 'Synthetic local example')
  port.listen(0, '127.0.0.1')
  await once(port, 'listening')
  const address = '127.0.0.1:' + port.address().port
  const origin = 'http://' + address
  await new Promise((resolve) => port.close(resolve))
  const env = {
    HOME: root,
    PATH: process.env.PATH,
    LANG: 'en_US.UTF-8',
    TMPDIR: root,
    CHAT_ORIGIN: origin,
  }
  execFileSync(local, ['init', data], { env, stdio: 'ignore' })
  host = spawn(local, ['serve', data], {
    env: {
      ...env,
      CHAT_LISTEN: address,
      CHAT_WEB: personal ? join(runtime, 'web') : join(base, '../../apps/web/chat/dist'),
    },
    stdio: 'ignore',
  })
  for (let i = 0; i < 60; i++) {
    if (
      await fetch(origin)
        .then((r) => r.ok)
        .catch(() => false)
    )
      break
    await delay(100)
  }
  desktop = await _electron.launch({
    executablePath,
    chromiumSandbox: true,
    args: ['--user-data-dir=' + join(root, 'profile'), ...(packaged ? [] : [base])],
    env: { ...env, VIBEONE_TOOLS: '1' },
  })
  await desktop.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
  }, project)
  const pages = () => desktop.context().pages()
  for (let i = 0; i < 60 && !pages().some((p) => p.url() === origin + '/'); i++) await delay(100)
  const chat = pages().find((p) => p.url() === origin + '/')
  const panel = pages().find((p) => p.url().startsWith('vo-local:'))
  assert.ok(chat && panel)
  const button = (page, name) => page.getByRole('button', { name, exact: true }).first()
  for (const page of [chat, panel]) page.setDefaultTimeout(6000)
  const key = readFileSync(join(data, 'owner.key'), 'utf8').trim()
  await chat
    .locator('input[name=key]')
    .fill(key)
    .catch(() => {
      throw Error('Login field failed')
    })
  await button(chat, '连接').click()
  const intro = chat.getByLabel('起步草稿')
  await intro.fill('仅测试工作区的本机草稿')
  await button(chat, '打开本机工具').click()
  await button(panel, '添加工作目录').waitFor()
  await panel.waitForFunction(async () => (await localPanel.call('state')).visible)
  const initial = await panel.evaluate(() => localPanel.call('state'))
  assert.deepEqual(initial.roots, [])
  assert.deepEqual(initial.enabled, [])
  assert.equal(await chat.evaluate(() => typeof window.localPanel), 'undefined')
  await button(panel, '收起本机工具').click()
  assert.equal(await intro.inputValue(), '仅测试工作区的本机草稿')
  await intro.press('Control+Enter')
  await chat.getByRole('dialog').locator('input:not([type=checkbox])').fill('个人工作区验收')
  await button(chat, '创建对话').click()
  await chat.locator('.box textarea').waitFor()
  assert.equal(await chat.locator('.box textarea').inputValue(), '仅测试工作区的本机草稿')
  await chat.locator('.box textarea').fill('')
  if (personal) {
    const editor = chat.locator('.box textarea')
    assert.equal(await chat.getByRole('button', { name: '插件命令', exact: true }).count(), 0)
    await button(chat, '项目插件').click()
    await button(chat, '信任并启用 协作提纲').waitFor()
    assert.equal(await chat.getByRole('button', { name: /^信任并启用 / }).count(), 8)
    await button(chat, '信任并启用 协作提纲').click()
    await button(chat, '停用 协作提纲').waitFor()
    await chat.keyboard.press('Escape')
    await button(chat, '插件命令').click()
    await button(chat, '插入协作提纲').click()
    await chat.waitForFunction(() =>
      document.querySelector('.box textarea')?.value.includes('请先给出协作计划'),
    )
    await editor.fill('')
    await button(chat, '项目插件').click()
    await button(chat, '停用 协作提纲').click()
    await button(chat, '信任并启用 协作提纲').waitFor()
    await chat.keyboard.press('Escape')
    await button(chat, '插件命令').waitFor({ state: 'detached' })
  }
  await button(chat, '本机工具').click()
  await button(panel, '添加工作目录').waitFor()
  const reminders = button(panel, '启用本机提醒')
  // Files-only builds deliberately omit reminders. In the full build the
  // production renderer must identify a valid conversation before any grant.
  if (await reminders.count()) {
    const snapshot = () => panel.evaluate(() => localPanel.call('state'))
    assert.ok(!('alerts' in (await snapshot())))
    await reminders.click()
    await panel.waitForFunction(async () => (await localPanel.call('state')).alerts?.ready)
    const { alerts, hint, roots } = await snapshot()
    assert.deepEqual(alerts, { ready: true, watching: false, ended: false, pending: false })
    assert.ok(!('running' in hint) && !('waiting' in hint))
    assert.deepEqual(roots, [])
    await button(panel, '停用本机提醒').click()
    await reminders.waitFor()
    assert.ok(!('alerts' in (await snapshot())))
  }
  await button(panel, '添加工作目录').click()
  await button(panel, '启用文件浏览').click()
  await button(panel, '打开文件').click()
  await panel.locator('.pierre-tree').waitFor()
  const state = await panel.evaluate(() => localPanel.call('state'))
  const headers = { Authorization: 'Bearer ' + key }
  const space = async () =>
    await fetch(origin + '/v1/projects/VO/space', { headers }).then((r) => r.json())
  const conversation = (await space()).sessions.find((s) => s.title === '个人工作区验收')
  assert.ok(conversation && conversation.id === state.hint.session)
  assert.equal(state.roots[0].name, 'local-project')
  assert.equal(await chat.evaluate(() => typeof window.localPanel), 'undefined')
  assert.ok(!JSON.stringify(state).includes(key))
  await button(panel, '收起本机工具').click()
  await chat.keyboard.press(process.platform === 'darwin' ? 'Meta+j' : 'Control+j')
  await panel.waitForFunction(async () => (await localPanel.call('state')).visible)
  await desktop.close()
  desktop = undefined
  assert.equal((await space()).sessions[0].id, conversation.id)
  console.info('Rust -> React -> desktop project and conversation verified', { packaged, personal })
  if (personal) {
    const closed = once(host, 'close')
    host.kill()
    await closed
    host = undefined
    const { verifyRetained } = await import('./personal/workbench.mjs')
    await verifyRetained({ root, runtime, executablePath })
  }
} finally {
  await desktop?.close().catch(() => {})
  if (host && host.exitCode === null) {
    const closed = once(host, 'close')
    host.kill()
    await closed
  }
  if (port.listening) port.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 4 })
}
