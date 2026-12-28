// This fixture owns the extracted archive, fake personal home, test records
// and listener. Never connect to a pre-existing process on the fixed port.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { _electron } from 'playwright'
import { waitForTemporaryHost } from './verify-ready.mjs'

const origin = 'http://127.0.0.1:4331'
const button = (page, name) => page.getByRole('button', { name, exact: true }).first()

async function reserve(onConnect) {
  const socket = createServer(onConnect)
  socket.listen(4331, '127.0.0.1')
  await once(socket, 'listening')
  return () => new Promise((resolve) => socket.close(resolve))
}

async function released() {
  for (let i = 0; i < 100; i++) {
    try {
      const release = await reserve((s) => s.destroy())
      await release()
      return
    } catch (e) {
      if (e.code !== 'EADDRINUSE') throw e
      await delay(50)
    }
  }
  throw Error('Personal Host did not release the launch port')
}

export async function verifyRetained({ root, runtime, executablePath }) {
  const home = realpathSync(root)
  const data = join(home, 'VibeOne-personal-v1')
  const file = join(data, 'desktop-local-data.json')
  const profile = join(data, 'desktop-local')
  const env = {
    HOME: home,
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
    LANG: 'en_US.UTF-8',
    TMPDIR: home,
    CHAT_ORIGIN: origin,
  }
  const args = ['--user-data-dir=' + profile, '--keep-personal-data']
  const local = join(runtime, 'vibeone-local')
  execFileSync(local, ['init', data], { env, stdio: 'ignore' })
  mkdirSync(profile, { mode: 0o700 })
  const owner = readFileSync(join(data, 'owner.key'), 'utf8').trim()
  let desktop
  async function reject(override = {}) {
    const child = spawn(executablePath, args, {
      env: { ...env, ...override },
      stdio: ['ignore', 'ignore', 'pipe'],
      timeout: 15000,
      killSignal: 'SIGKILL',
    })
    let message = ''
    child.stderr.on('data', (chunk) => {
      message += chunk
    })
    const [status] = await once(child, 'close')
    assert.equal(status, 1)
    assert.ok(message.includes('Check the personal package') && !message.includes(owner))
  }
  async function open(retained = true) {
    desktop = await _electron.launch({
      executablePath,
      chromiumSandbox: true,
      args: retained ? args : args.slice(0, 1),
      env,
      timeout: 18000,
    })
    const chat = () =>
      desktop
        .context()
        .pages()
        .find((p) => p.url() === origin + '/')
    for (let i = 0; i < 120 && !chat() && desktop.process().exitCode === null; i++) await delay(100)
    const page = chat()
    assert.ok(page, 'Expected the packaged chat page')
    page.setDefaultTimeout(9000)
    await page.locator('input[name=key]').waitFor()
    assert.equal(await page.locator('input[name=key]').inputValue(), '')
    const boundaries = await desktop.evaluate(({ webContents }, origin) => {
      const pages = webContents.getAllWebContents()
      const chat = pages.find((p) => p.getURL() === origin + '/')
      const helper = pages.find((p) => p.getURL() === origin + '/healthz')
      const tools = pages.find((p) => p.getURL().startsWith('vo-local:'))
      return [
        chat.session.isPersistent(),
        chat.session.getStoragePath(),
        !!helper && helper.session === chat.session,
        !!tools && tools.session !== chat.session,
      ]
    }, origin)
    assert.deepEqual(boundaries, [false, null, retained, true])
    assert.equal(await page.evaluate(() => typeof window.localPanel), 'undefined')
    const click = (name) => button(page, name).click()
    const login = async () => {
      await page
        .locator('input[name=key]')
        .fill(owner)
        .catch(() => {
          throw Error('Test credential entry failed')
        })
      await click('连接')
      await button(page, '项目插件').waitFor()
    }
    return { page, click, login }
  }
  async function close(status = 0) {
    const ended = once(desktop.process(), 'exit')
    await desktop.close()
    desktop = undefined
    assert.deepEqual(await ended, [status, null])
  }
  async function temporary() {
    const child = spawn(local, ['serve', data], {
      env: { ...env, CHAT_WEB: join(runtime, 'web'), CHAT_LISTEN: '127.0.0.1:4331' },
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    const closed = once(child, 'close')
    try {
      await waitForTemporaryHost(child)
      assert.equal(child.exitCode, null)
      assert.equal(child.signalCode, null)
      const { page } = await open(false)
      assert.ok(
        await page.evaluate(
          async () =>
            !localStorage.length &&
            !sessionStorage.length &&
            !document.cookie &&
            !(await indexedDB.databases()).length &&
            !(await caches.keys()).length,
        ),
      )
      await close()
    } finally {
      if (child.exitCode === null) child.kill('SIGTERM')
      await closed
    }
  }

  try {
    let unexpected = false
    const release = await reserve((s) => {
      unexpected = true
      s.destroy()
    })
    try {
      await reject()
      await reject({ CHAT_ORIGIN: 'http://127.0.0.1:4332' })
      assert.ok(!unexpected && !existsSync(file))
    } finally {
      await release()
    }

    {
      const { page, login, click } = await open()
      await login()
      await page.locator('nav').getByRole('button', { name: /^设置/ }).click()
      await page.getByRole('combobox', { name: '外观' }).selectOption('dark')
      await click('关闭')
      await click('项目插件')
      await click('信任并启用 随手记')
      await click('打开随手记')
      await click('新建笔记')
      await page.getByLabel('标题', { exact: true }).fill('本机合成笔记')
      await page.getByLabel('正文', { exact: true }).fill('已保存的合成正文')
      await click('保存记录')
      await button(page, '编辑 本机合成笔记').waitFor()
      await click('返回项目插件')
      await click('停用 随手记')
      await click('信任并启用 事项看板')
      await click('打开事项看板')
      await click('新建事项')
      await page.getByLabel('标题', { exact: true }).fill('下次核对')
      await click('保存事项')
      await button(page, '编辑 下次核对').waitFor()
      await page.evaluate(async () => {
        document.cookie = 'verification=not-retained; Max-Age=3600; SameSite=Strict'
        localStorage.setItem('unknown', 'not-retained')
        localStorage.setItem('vo:widths:["guest","VO"]', 'not-retained')
        sessionStorage.setItem('draft', 'not-retained')
        const cache = await caches.open('not-retained')
        await cache.put('/example', new Response('not-retained'))
        await new Promise((resolve, reject) => {
          const req = indexedDB.open('vibeone-app-data', 1)
          req.onerror = () => reject(Error())
          req.onsuccess = () => {
            const tx = req.result.transaction('records', 'readwrite')
            const store = tx.objectStore('records')
            for (const key of [
              ['VO', 'guest', 'dev.vibeone.journal'],
              ['TEST', 'owner', 'dev.vibeone.board'],
              ['VO', 'owner', 'other'],
            ])
              store.put({ raw: 'not-retained' }, key)
            tx.onabort = () => reject(Error())
            tx.oncomplete = () => resolve()
            req.result.close()
          }
        })
      })
      assert.ok(!existsSync(file))
      await close()
      await released()
    }

    const first = readFileSync(file, 'utf8')
    assert.equal(statSync(file).mode & 0o7777, 0o600)
    assert.equal(JSON.parse(first).data.records.length, 2)
    for (const marker of ['vo:apps:', 'not-retained', owner, 'owner.key', 'http://', 'login'])
      assert.ok(!first.includes(marker), 'Unexpected value in local data')
    await temporary()
    assert.equal(readFileSync(file, 'utf8'), first)

    {
      const { page, login, click } = await open()
      assert.ok(
        await page.evaluate(
          async () =>
            localStorage.getItem('vo:theme') === 'dark' &&
            !document.cookie &&
            !sessionStorage.length &&
            !localStorage.getItem('unknown') &&
            !(await caches.keys()).length,
        ),
      )
      await login()
      await click('项目插件')
      await button(page, '信任并启用 事项看板').waitFor()
      await click('信任并启用 随手记')
      await click('打开随手记')
      await click('编辑 本机合成笔记')
      assert.equal(await page.getByLabel('正文', { exact: true }).inputValue(), '已保存的合成正文')
      await click('返回列表')
      await click('返回项目插件')
      await click('停用 随手记')
      await click('管理本地数据 随手记')
      await click('确认清除')
      await page.getByText('已清除本地记录。', { exact: true }).waitFor()
      await click('返回')
      await click('信任并启用 事项看板')
      await click('打开事项看板')
      await button(page, '编辑 下次核对').waitFor()
      await close()
      await released()
    }
    const last = readFileSync(file, 'utf8')
    assert.ok(!last.includes('合成笔记') && last.includes('下次核对'))
    assert.equal(JSON.parse(last).data.records.length, 1)
    // Either loss of the storage view or invalid data in an approved field
    // must fail the entire save, including unrelated valid setting changes.
    for (const mode of ['lost-view', 'bad-value']) {
      const { page } = await open()
      await page.evaluate(() => localStorage.setItem('vo:theme', 'light'))
      if (mode === 'lost-view') {
        await desktop.evaluate(({ webContents }, origin) => {
          const helper = webContents
            .getAllWebContents()
            .find((w) => w.getURL() === origin + '/healthz')
          helper.close()
        }, origin)
      } else {
        await page.evaluate(() => localStorage.setItem('vo:accent', 'invalid'))
      }
      await close(1)
      await released()
      assert.equal(readFileSync(file, 'utf8'), last)
    }
    const { page } = await open()
    await page.evaluate(() => localStorage.setItem('vo:theme', 'light'))
    const exited = once(desktop.process(), 'exit')
    desktop.process().kill('SIGKILL')
    assert.deepEqual(await exited, [null, 'SIGKILL'])
    desktop = undefined
    await released()
    assert.equal(readFileSync(file, 'utf8'), last)
    writeFileSync(file, '{')
    await reject()
    assert.equal(readFileSync(file, 'utf8'), '{')
    await released()
    console.info(
      'Packaged private retention, temporary isolation, reset and crash recovery verified',
    )
  } finally {
    await desktop?.close().catch(() => {})
  }
}
