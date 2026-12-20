// Local-only App lifecycle test. Review packages are independent of the Vite build.
import { chromium, expect } from '@playwright/test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withLab } from './lab.mjs'
const source = fileURLToPath(new URL('../../../examples/cluster-plugins/', import.meta.url))
const review = join(source, 'delivery-checks')
const shot = process.env.VIBEONE_REVIEW_SCREENSHOTS
await withLab(async ({ origin, keys, bin, env }) => {
  const stage = (dir) => execFileSync(bin, ['stage', dir], { env })
  stage(review)
  stage(join(source, 'dependency-inspector'))
  const temporary = mkdtempSync(join(tmpdir(), 'vo-app-'))
  const browser = await chromium.launch({ channel: process.env.VIBEONE_BROWSER })
  const errors = []
  const login = async (token) => {
    const page = await browser.newPage({
      viewport: { width: 1380, height: 870 },
      reducedMotion: 'reduce',
    })
    page.on('pageerror', (err) => errors.push(err.message))
    page.setDefaultTimeout(6000)
    await page.goto(origin + '/#/VO/integrations')
    await page.getByLabel('访问密钥').fill(token)
    await page.getByRole('button', { name: '登录', exact: true }).click()
    await expect(page.locator('main h1')).toHaveText('插件中心')
    return page
  }
  const body = {
    type: 'requirement.create',
    items: [],
    value: {
      title: '导出完成后通知申请人',
      description: '研发工单',
      priority: 1,
      owner: 'PM',
      criteria: ['收到通知'],
    },
  }
  try {
    const setup = await fetch(origin + '/api/projects/VO/commands', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + keys.VO_PM,
        'idempotency-key': 'plugin-review-1',
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    })
    assert.equal(setup.status, 200)
    const page = await login(keys.VO_ADM)
    const click = (name) => page.getByRole('button', { name, exact: true }).click()
    const show = async (name) => {
      await click('获取插件')
      await page.locator('.ext-row').filter({ hasText: name }).click()
      await expect(page.locator('.ext-inspector h2')).toHaveText(name)
    }
    const consent = async (name) => {
      const btn = page.getByRole('button', { name, exact: true })
      await expect(btn).toBeDisabled()
      await page.getByLabel('信任此版本并确认授权').focus()
      await page.keyboard.press('Space')
      await page.keyboard.press('Tab')
      await expect(btn).toBeFocused()
      await page.keyboard.press('Enter')
    }
    await show('交付核对')
    for (const width of [1380, 820, 390, 320]) {
      await page.setViewportSize({ width, height: 860 })
      for (const mode of ['light', 'dark']) {
        await page.evaluate((t) => (document.documentElement.dataset.theme = t), mode)
        assert(
          await page.evaluate(
            () =>
              document.documentElement.scrollWidth <= innerWidth &&
              document.querySelector('main').scrollWidth <=
                document.querySelector('main').clientWidth,
          ),
        )
        if (shot && (width === 1380 || width === 320))
          await page.screenshot({ path: join(shot, 'extensions-' + width + '-' + mode + '.png') })
      }
    }
    await page.setViewportSize({ width: 1380, height: 870 })
    await consent('安装并启用')
    await expect(page.getByRole('button', { name: '停用', exact: true })).toBeVisible()
    await page.getByLabel('验收标签').fill('核对项目')
    await click('保存设置')
    await expect(page.getByText('保存设置成功', { exact: true })).toBeVisible()
    await show('任务依赖分析')
    await consent('安装并启用')
    await expect(page.locator('.ext-row')).toHaveCount(2)
    const detail = async () => {
      await page.goto(origin + '/#/VO/work/VO-1/overview')
      await expect(page.locator('.ext-panel')).toHaveCount(2)
      await expect(page.getByText(/核对项目 0 \/ 1/)).toBeVisible()
    }
    await detail()
    await click('核对缺项')
    await expect(page.getByText('尚未拆解任务', { exact: true })).toBeVisible()
    const admin = async () => {
      await page.goto(origin + '/#/VO/integrations')
      await page.locator('.ext-row').filter({ hasText: '交付核对' }).click()
    }
    await admin()
    const manifest = JSON.parse(readFileSync(join(review, 'plugin.json'), 'utf8'))
    function update(version, code) {
      writeFileSync(join(temporary, 'plugin.json'), JSON.stringify({ ...manifest, version }))
      writeFileSync(join(temporary, 'app.mjs'), code)
      stage(temporary)
    }
    update(
      '1.1.0',
      "export default {apiVersion:'0.1',activate(ctx){ctx.panels.register('unknown',()=>null)}}",
    )
    await click('刷新插件')
    await show('交付核对')
    await consent('确认更新')
    await expect(page.getByRole('alert')).toContainText('插件注册与声明不一致')
    await detail()
    update('1.2.0', readFileSync(join(review, 'app.mjs'), 'utf8').replace('任务完成 ', '累计完成 '))
    await admin()
    await click('刷新插件')
    await show('交付核对')
    await expect(page.locator('.ext-inspector')).toContainText('1.2.0')
    await consent('确认更新')
    await expect(page.locator('.ext-inspector')).toContainText('已启用')
    await detail()
    await expect(page.getByText(/累计完成 0/)).toBeVisible()
    await admin()
    await click('停用')
    await expect(page.getByRole('button', { name: '启用', exact: true })).toBeVisible()
    await page.goto(origin + '/#/VO/work/VO-1/overview')
    await expect(page.locator('.ext-panel')).toHaveCount(1)
    await expect(page.getByText('交付进度', { exact: true })).toHaveCount(0)
    await admin()
    await page.getByLabel('验收标签').fill('未保存的草稿')
    await click('启用')
    await detail()
    await page.reload()
    await expect(page.getByText(/核对项目 0 \/ 1/)).toBeVisible()
    const viewer = await login(keys.VO_READ)
    await expect(viewer.locator('.ext-row')).toHaveCount(2)
    await expect(viewer.getByRole('button', { name: '获取插件' })).toHaveCount(0)
    await admin()
    await click('卸载插件')
    await click('确认卸载')
    await expect(page.locator('.ext-row')).toHaveCount(1)
    await page.reload()
    await expect(page.locator('.ext-row')).toHaveCount(1)
    assert.deepEqual(errors, [])
    console.log(
      'Apps passed: permission, keyboard, settings, two packages, failed then successful update, disable, enable, member scope, uninstall and reload',
    )
  } finally {
    await browser.close()
    rmSync(temporary, { recursive: true, force: true })
  }
})
