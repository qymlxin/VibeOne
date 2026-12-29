import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { readFileSync } from 'node:fs'
import { desk } from './support.ts'
import { privateUrl } from './urls.ts'
import { testKey } from '../tests/fixtures.ts'
import { usageReport } from '../packages/contracts/usage-schema.ts'
async function enter(page: Page, path: string, person: string) {
  const { click } = desk(page)
  await page.goto(privateUrl + '/#/' + path)
  await page.locator('.access form').waitFor()
  if (!(await page.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill(testKey('USER_' + person))
  await click('登录')
  await expect(page.getByRole('main')).toBeVisible()
}
test('an administrator can drill down by day, recover from stale data and export only aggregate totals', async ({
  page,
}, info) => {
  const { button, click } = desk(page)
  let broken = false
  await page.route('**/api/projects/METER/usage?*', (route) =>
    broken
      ? route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
      : route.continue(),
  )
  await enter(page, 'METER/runs', 'METER_ADMIN')
  await button('AI 用量').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('h1')).toHaveText('AI 用量')
  await expect(page.locator('.usage-report')).toContainText('启动 7 次 · 已上报 6 次 · 缺报 1 次')
  await expect(page.locator('.usage-total')).toHaveCount(2)
  const accessible = async () => {
    const report = await new AxeBuilder({ page }).include('.usage-report').analyze()
    expect(
      report.violations.map((v) => [v.id, v.nodes[0]?.target, v.nodes[0]?.failureSummary]),
    ).toEqual([])
  }
  await accessible()
  await page.screenshot({ path: info.outputPath('usage-main.png') })
  await click('近 90 天')
  await expect(page.locator('.usage-bars div')).toHaveCount(90)
  const slider = page.getByRole('slider', { name: '选择统计日期' })
  await slider.focus()
  await page.keyboard.press('Home')
  await expect(page.getByText('所选日期没有角色启动。')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.usage-total')).toHaveCount(2)
  await click('近 7 天')
  await expect(page.locator('.usage-bars div')).toHaveCount(7)
  await expect(page.locator('.usage-report')).toContainText('启动 5 次 · 已上报 4 次 · 缺报 1 次')
  await click('切换主题')
  broken = true
  await click('刷新')
  await expect(page.locator('.usage-report [role=alert]')).toContainText('暂停下载')
  await expect(button('导出近 7 天')).toBeDisabled()
  broken = false
  await click('刷新')
  await expect(button('导出近 7 天')).toBeEnabled()
  await accessible()
  await page.setViewportSize({ width: 320, height: 800 })
  await expect(page.locator('.usage-bars div')).toHaveCount(7)
  expect(
    await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBeTruthy()
  await page.screenshot({ path: info.outputPath('usage-narrow.png') })
  await click('上一天')
  await expect(button('全部日期')).toBeVisible()
  const file = page.waitForEvent('download')
  await click('导出近 7 天')
  const dl = await file
  const raw = readFileSync(await dl.path(), 'utf8')
  const report = usageReport.parse(JSON.parse(raw))
  expect(report.days).toBe(7)
  expect(report.demo).toBeFalsy()
  expect(report.rows).toHaveLength(5)
  expect(report.rows.filter((r) => r.reported === 0)).toHaveLength(1)
  expect(raw).not.toMatch(/meter_admin|METER-2|confidential|private/)
  await dl.delete()
  await click('返回执行')
  await expect(page.locator('h1')).toHaveText('AI 执行')
})
test('no admin usage request from a direct viewer link and clear empty states for the demo', async ({
  page,
}) => {
  const hits: string[] = []
  page.on('request', (req) => {
    if (req.url().includes('/api/projects/WATCH/usage')) hits.push(req.url())
  })
  await enter(page, 'WATCH/usage', 'WATCH_VIEWER')
  const { button, click } = desk(page)
  await expect(page.getByText('仅管理员可以查看 AI 用量。')).toBeVisible()
  await click('返回执行')
  await expect(button('AI 用量')).toHaveCount(0)
  expect(hits).toEqual([])
  await page.goto('/#/VO/usage')
  await expect(page.locator('.usage-report')).toContainText('还没有启动记录')
  await expect(page.locator('.usage-meta')).toContainText('演示样例')
})
