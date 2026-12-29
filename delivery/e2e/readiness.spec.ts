import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { readFileSync } from 'node:fs'
import { desk } from './support.ts'
import { privateUrl } from './urls.ts'
import { testKey } from '../tests/fixtures.ts'
import { readinessReport } from '../packages/contracts/readiness.ts'

test('admin delivery checks export all fixed facts after recovery and navigate to operational evidence', async ({
  page,
}, info) => {
  const { button, click } = desk(page)
  let broken = false
  await page.route('**/api/projects/VO/readiness', (route) =>
    broken
      ? route.fulfill({ status: 503, body: '{}', contentType: 'application/json' })
      : route.continue(),
  )
  await page.goto('/#/VO/integrations')
  await button('交付自检').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('h1')).toHaveText('交付自检')
  await expect(page.locator('.readiness-row')).toHaveCount(18)
  await expect(page.locator('.readiness')).toContainText('演示样例')
  await expect(page.getByRole('button', { name: '集成与插件', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  )
  const accessibility = async () => {
    const results = await new AxeBuilder({ page }).include('.readiness').analyze()
    expect(
      results.violations.map((v) => [v.id, v.nodes[0]?.target, v.nodes[0]?.failureSummary]),
    ).toEqual([])
  }
  await accessibility()
  await page.screenshot({ path: info.outputPath('readiness.png') })
  broken = true
  await click('刷新自检')
  await expect(page.locator('.readiness [role=alert]')).toContainText('上次结果')
  await expect(button('下载报告')).toBeDisabled()
  await expect(page.locator('.readiness-row')).toHaveCount(18)
  broken = false
  await click('重新核对')
  await expect(button('下载报告')).toBeEnabled()
  await click('切换主题')
  await accessibility()
  const filter = page.getByRole('button', { name: /^未启用 \d/ })
  await filter.focus()
  await page.keyboard.press('Enter')
  await expect(filter).toHaveAttribute('aria-pressed', 'true')
  const file = page.waitForEvent('download')
  await click('下载报告')
  const result = await file
  const raw = readFileSync(await result.path(), 'utf8')
  const report = readinessReport.parse(JSON.parse(raw))
  expect(report.project).toBe('VO')
  expect(report.demo).toBeTruthy()
  expect(report.checks).toHaveLength(18)
  expect(raw).not.toMatch(/http:\/\/|https:\/\/|@|DEMO_|星云|127\.0\.0\.1/)
  await result.delete()
  await click('全部 18')
  for (const width of [1100, 930, 821, 650, 500, 390, 320]) {
    await page.setViewportSize({ width, height: 820 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(
      await page
        .locator('.readiness-row')
        .evaluateAll((rows) => rows.every((el) => el.scrollWidth <= el.clientWidth + 1)),
    ).toBe(true)
  }
  await page.screenshot({ path: info.outputPath('readiness-mobile.png') })
  await click('发布检查 · 资源目录')
  await expect(page.locator('h1')).toHaveText('资源目录')
})
test('the direct readiness link never loads diagnostics for a viewer', async ({ page }) => {
  const { click, button } = desk(page)
  const hits: string[] = []
  page.on('request', (req) => {
    if (req.url().includes('/api/projects/WATCH/readiness')) hits.push(req.url())
  })
  await page.goto(privateUrl + '/#/WATCH/readiness')
  await page.locator('.access form').waitFor()
  if (!(await page.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill(testKey('USER_WATCH_VIEWER'))
  await click('登录')
  await expect(page.getByText('仅管理员可以查看交付自检。')).toBeVisible()
  await expect(button('下载报告')).toHaveCount(0)
  await click('返回集成')
  await expect(button('交付自检')).toHaveCount(0)
  expect(hits).toEqual([])
})

test('an unconfigured workspace guides administrators to the right catalog without staging any operation', async ({
  page,
}) => {
  const { click, button } = desk(page)
  await page.goto('/#/VO/readiness')
  await expect(page.locator('.readiness-row')).toHaveCount(18)
  await expect(page.locator('.readiness')).not.toContainText('0 / 0')
  await click('执行器连接 · 配置接入')
  await expect(page).toHaveURL(/#\/VO\/connections\/runner$/)
  await expect(page.getByRole('button', { name: /^开发与评审/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(button('添加编码执行器')).toBeVisible()
  await expect(button('核对方案 0')).toBeDisabled()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.goto('/#/VO/connections/monitor')
  await expect(page.getByRole('button', { name: /^基础设施/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await page.goto('/#/VO/connections/unknown')
  await expect(page.getByRole('button', { name: /^业务收集/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await page.goto('/#/VO/readiness')
  await click('企业身份 · 成员权限')
  await expect(button('企业登录')).toBeEnabled()
})
