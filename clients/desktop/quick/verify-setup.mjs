import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { buildView } from './view.mjs'
import { verifyConnection } from './verify-connection.mjs'
const out = await mkdtemp(join(tmpdir(), 'vo-panel-'))
const browser = await chromium.launch({ channel: process.env.VIBEONE_BROWSER || undefined })
try {
  await buildView(out)
  for (const [width, height, colorScheme] of [
    [568, 624, 'light'],
    [568, 624, 'dark'],
    [393, 674, 'light'],
    [320, 480, 'dark'],
  ]) {
    await verifyConnection(browser, out, Math.min(512, width), Math.min(440, height), colorScheme)
    const page = await browser.newPage({
      viewport: { width, height },
      colorScheme,
      reducedMotion: 'reduce',
    })
    const errors = []
    page.setDefaultTimeout(4000)
    page.on('pageerror', (error) => errors.push(error.name))
    page.on('request', (r) => {
      if (!r.url().startsWith('file://')) errors.push('network')
    })
    await page.addInitScript(() => {
      const success = (value) => ({ ok: true, value })
      const log = (window.trail = [])
      let stopped
      const view = {
        name: '个人工作区',
        current: true,
        detected: { codex: '/example/.local/bin/codex', claude: null },
        active: null,
        folder: null,
      }
      window.localAgents = {
        onStop(cb) {
          stopped = cb
        },
        status: async () => success(view),
        choose: async () => success('/example/' + 'project-测试'.repeat(12)),
        reset: async () => success(null),
        guide: async (engine) => {
          log.push(engine)
          return success()
        },
        async start(codex, key, write) {
          log.push({ codex, hasKey: !!key, write })
          return { ok: false, reason: write ? 'declined' : 'workspace' }
        },
        stop: async () => {
          view.active = null
          view.current = true
          return success(view)
        },
        close() {
          log.push('close')
        },
      }
      window.installBoth = () => {
        view.detected = {
          codex: '/example/.local/bin/codex',
          claude: '/example/' + '工具'.repeat(50) + '/claude',
        }
      }
      window.missing = () => {
        view.detected = { codex: null, claude: null }
      }
      window.other = () => {
        view.active = { codex: true, claude: false, edit: true }
        view.folder = '/example/demo'
        view.current = false
      }
      window.offline = () => {
        view.active = null
        view.current = true
        stopped()
      }
    })
    await page.goto(pathToFileURL(join(out, 'index.html')).href)
    const el = (id) => page.locator('#' + id)
    const click = (label) => page.getByRole('button', { name: label, exact: true }).click()
    const focused = (id) => page.waitForFunction((id) => document.activeElement.id === id, id)
    const fits = async () =>
      assert.ok(
        await page.evaluate(() =>
          [
            document.documentElement,
            document.querySelector('main'),
            document.querySelector('.scroll'),
          ].every((s) => s.scrollWidth <= s.clientWidth),
        ),
      )
    const shot = async (tag) => {
      await fits()
      assert.ok(
        await page
          .locator('.notice')
          .evaluate(
            (el) =>
              el.getBoundingClientRect().bottom <= innerHeight &&
              el.getBoundingClientRect().top >= 0,
          ),
      )
      if (process.env.VO_PANEL_IMAGES)
        await page.screenshot({
          path: join(process.env.VO_PANEL_IMAGES, tag + width + colorScheme + '.png'),
        })
    }
    await focused('enable')
    await shot('first')
    assert.equal(await el('write').count(), 0)
    await page.keyboard.press('Enter')
    await focused('issue')
    assert.ok((await el('issue').textContent()).includes('目录'))
    await el('choose').click()
    const permit = el('write')
    await permit.waitFor()
    assert.ok(!(await permit.isChecked()))
    await permit.focus()
    await page.keyboard.press('Space')
    assert.equal(await el('enable').textContent(), '核对写入权限')
    assert.ok((await page.locator('.notice').textContent()).includes('删除'))
    await shot('consent')
    await el('enable').click()
    await focused('issue')
    assert.match(await el('issue').textContent(), /取消写入授权/)
    assert.ok(!(await permit.isChecked()))
    await shot('declined')
    await permit.check()
    await el('choose').click()
    assert.ok(!(await permit.isChecked()))
    await permit.check()
    await el('refresh').click()
    await focused('refresh')
    assert.equal(await permit.count(), 0)
    await el('choose').click()
    await permit.check()
    await el('codex').uncheck()
    assert.ok(!(await permit.isChecked()))
    assert.ok(await el('enable').isDisabled())
    assert.equal(await el('expand').count(), 0)
    await el('install-claude').click()
    await focused('install-claude')
    await page.evaluate(() => window.installBoth())
    await el('refresh').click()
    await focused('refresh')
    assert.equal(await el('install-claude').count(), 0)
    assert.ok(!(await el('codex').isChecked()))
    await el('paths').click()
    assert.match(await el('detected').textContent(), /\/example\/\.local\/bin\/codex/)
    await shot('paths')
    await el('paths').click()
    await el('choose').click()
    await el('expand').click()
    await focused('key')
    await shot('expanded')
    const field = el('key')
    assert.equal(await field.getAttribute('type'), 'password')
    await permit.check()
    await field.fill('invalid'.repeat(7))
    assert.ok(!(await permit.isChecked()))
    assert.ok(await el('enable').isDisabled())
    await field.fill('sk-ant-' + 'api03-' + 'x'.repeat(35))
    await shot('filled')
    await permit.check()
    assert.match(await page.locator('.notice').textContent(), /逐次确认/)
    assert.doesNotMatch(await page.locator('.notice').textContent(), /删除/)
    await permit.uncheck()
    assert.ok(await el('enable').isEnabled())
    await el('enable').click()
    await focused('issue')
    assert.equal(await field.inputValue(), '')
    await field.fill('another-input')
    await el('expand').click()
    assert.equal(await field.count(), 0)
    await page.evaluate(() => window.missing())
    await el('refresh').click()
    await focused('refresh')
    await shot('missing')
    assert.ok(await el('enable').isDisabled())
    assert.equal(await el('codex').count(), 0)
    assert.equal(await el('expand').count(), 0)
    await el('install-codex').click()
    await focused('install-codex')
    await page.evaluate(() => {
      window.installBoth()
      window.other()
    })
    await el('refresh').click()
    await page.getByText('已启用本机执行').waitFor()
    await shot('active')
    assert.equal(await el('mode').textContent(), '本次可修改代码')
    assert.equal(await permit.count(), 0)
    await click('停用智能体')
    await focused('enable')
    await page.evaluate(() => window.offline())
    await focused('issue')
    await page.keyboard.press('Escape')
    assert.deepEqual(await page.evaluate(() => window.trail), [
      { codex: true, hasKey: false, write: false },
      { codex: true, hasKey: false, write: true },
      'claude',
      { codex: false, hasKey: true, write: false },
      'codex',
      'close',
    ])
    assert.deepEqual(errors, [])
    console.log('Personal settings', width, colorScheme, 'passed')
    await page.close()
  }
} finally {
  await browser.close()
  await rm(out, { recursive: true, force: true })
}
