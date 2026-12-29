import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { buildView } from './view.mjs'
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
      let cancel, stopped
      let fail = true
      const view = {
        name: '个人工作区',
        current: true,
        detected: { codex: true, claude: false },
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
        inspect: async () => success('missing'),
        install: () =>
          new Promise((resolve) => {
            cancel = () => resolve({ ok: false, reason: 'cancel' })
            window.finish = () =>
              resolve(fail ? { ok: false, reason: 'install' } : success('ready'))
            window.succeed = () => {
              fail = false
            }
          }),
        cancel() {
          cancel()
        },
        remove: async () => success('missing'),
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
    await el('expand').click()
    await focused('install')
    await shot('expanded')
    await el('install').click()
    await focused('cancel')
    await page.keyboard.press('Escape')
    await focused('install')
    await el('install').click()
    await focused('cancel')
    await page.evaluate(() => window.finish())
    await focused('issue')
    assert.ok((await el('issue').textContent()).includes('安装未完成'))
    await page.evaluate(() => window.succeed())
    const install = async () => {
      await el('install').click()
      await focused('cancel')
      await page.evaluate(() => window.finish())
      await focused('key')
    }
    await install()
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
    await click('移除组件')
    await click('确认移除')
    await focused('install')
    await install()
    await field.fill('another-input')
    await el('expand').click()
    assert.equal(await field.count(), 0)
    await page.evaluate(() => window.other())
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
      { codex: false, hasKey: true, write: false },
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
