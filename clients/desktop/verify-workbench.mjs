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
const local = join(
  base,
  '../../crates/local-host/target',
  process.argv.includes('--release-host') ? 'release' : 'debug',
  'vibeone-local',
)
const packaged = process.argv.includes('--packaged')
const executablePath = packaged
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
    env: { ...env, CHAT_LISTEN: address, CHAT_WEB: join(base, '../../apps/web/chat/dist') },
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
  await button(chat, '新建对话').click()
  await chat.getByRole('dialog').locator('input:not([type=checkbox])').fill('个人工作区验收')
  await button(chat, '创建对话').click()
  await chat.locator('.box textarea').waitFor()
  await button(chat, '本机工具').click()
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
  console.info('Rust -> React -> desktop project and conversation verified', { packaged })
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
