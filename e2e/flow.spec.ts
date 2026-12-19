import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { desk } from './support.ts'
import { testKey } from '../tests/fixtures.ts'
import { privateUrl } from './urls.ts'
import { flowReport } from '../packages/contracts/flow-schema.ts'

async function enter(page: Page, viewer = false) {
  const { click } = desk(page)
  await page.goto(privateUrl + '/#/FLOW/releases')
  await page.locator('.access form').waitFor()
  if (!(await page.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill(testKey(viewer ? 'USER_FLOW_VIEWER' : 'USER_FLOW_PRODUCT'))
  await click('登录')
  await expect(page.locator('h1')).toHaveText('发布中心')
}
async function check(page: Page) {
  const result = await new AxeBuilder({ page })
    .include('.flow-report')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(result.violations.map((v) => [v.id, v.nodes[0]?.failureSummary])).toEqual([])
  expect(
    await page
      .locator('.flow-report,.flow-link,.flow-stage,.flow-tiles button')
      .evaluateAll((rows) => rows.every((el) => el.scrollWidth <= el.clientWidth + 1)),
  ).toBeTruthy()
}

test('a product lead can verify scoped UTC delivery data, reconcile page exports and open a linked issue', async ({
  page,
}, info) => {
  await enter(page)
  const { button, click } = desk(page)
  const report = page.locator('.flow-report'),
    details = report.locator('.flow-page')
  await button('交付度量').focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#\/FLOW\/flow$/)
  await expect(report).toContainText('FLOW · UTC')
  await expect(report.getByRole('button', { name: /核对生产部署/ })).toContainText(
    '成功 1 · 失败 0',
  )
  await expect(report.getByRole('button', { name: /核对生产回滚/ })).toContainText('100%')
  await expect(details.locator('li')).toHaveCount(20)
  await expect(details.locator('h2')).toContainText('22')
  await check(page)
  await page.screenshot({ path: info.outputPath('flow-wide.png') })
  for (const days of [90, 7]) {
    await click('近 ' + days + ' 天')
    await expect(report.getByRole('button', { name: '近 ' + days + ' 天' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await expect(details.locator('li')).toHaveCount(20)
  }
  await click('下一页')
  await expect(details.locator('h2')).toBeFocused()
  await expect(details.locator('li')).toHaveCount(2)
  const saved = page.waitForEvent('download')
  await click('导出摘要与本页')
  const file = await saved
  const bytes = await (await file.createReadStream()).toArray()
  const raw = Buffer.concat(bytes).toString('utf8')
  const data = flowReport.parse(JSON.parse(raw))
  expect(file.suggestedFilename()).toMatch(/^FLOW-flow-7d-.*-delivery-all-20.json$/)
  expect(data.page.offset).toBe(20)
  expect(data.page.total).toBe(22)
  expect(data.demo).toBe(false)
  expect(data.page.items.map((r) => r.id)).toHaveLength(2)
  expect(raw).not.toMatch(/private|内部|账单|https?:|flow_product|credential|notes|title/i)
  await file.delete()
  await click('上一页')
  await expect(details.locator('li')).toHaveCount(20)
  await click('切换主题')
  await page.setViewportSize({ width: 320, height: 800 })
  await report.locator('.flow-rules summary').focus()
  await page.keyboard.press('Enter')
  await expect(report.locator('dl')).toContainText('只计算已确认的成功与失败')
  await report.locator('.flow-rules summary').click()
  await expect(report.locator('dl')).toBeHidden()
  await page.locator('main.destination').evaluate((el) => (el.scrollTop = 0))
  await check(page)
  await page.screenshot({ path: info.outputPath('flow-narrow.png') })
  await click('开发中 · 关联未解决事件 1')
  await expect(details.locator('h2')).toBeFocused()
  await expect(details).toContainText('开发中 · 逾期 · 关联事件')
  await details.locator('.flow-link').first().click()
  await expect(page).toHaveURL(/#\/FLOW\/work\/FLOW-1\/delivery$/)
  await expect(page.locator('h1')).toContainText('账单核对 FLOW-1')
  await expect(page.getByText('账单链接无法访问', { exact: true })).toBeVisible()
})

test('the report disables stale downloads and takes a missing duration to its matching incident', async ({
  page,
}) => {
  await enter(page)
  const { button, click } = desk(page)
  await click('交付度量')
  const report = page.locator('.flow-report'),
    details = report.locator('.flow-page')
  await expect(report).toContainText('解决 1 · 缺失 1')
  const exportButton = button('导出摘要与本页')
  await page.route(
    '**/api/projects/FLOW/flow?*scope=deploy*',
    async (r) =>
      r.fulfill({
        status: 409,
        json: { code: 'conflict', message: '项目数据已更新' },
      }),
    { times: 1 },
  )
  await report.getByRole('button', { name: /核对生产部署/ }).click()
  await expect(report.getByRole('alert')).toContainText('请刷新')
  await expect(exportButton).toBeDisabled()
  await click('刷新')
  await expect(exportButton).toBeEnabled()
  await report.getByRole('button', { name: /核对事件恢复耗时/ }).click()
  await expect(details.getByText('时长缺失')).toBeVisible()
  await details.locator('.flow-link').first().click()
  await expect(page).toHaveURL(/#\/FLOW\/incidents\/[0-9a-f-]+/)
  await expect(page.getByText('仅收到恢复通知', { exact: true })).toBeVisible()
  await expect(page.getByText('账单链接无法访问', { exact: true })).toHaveCount(0)
})

test('a viewer never sees a flow entry and direct navigation makes no report request', async ({
  page,
}) => {
  let reads = 0
  page.on('request', (r) => {
    if (r.url().includes('/api/projects/FLOW/flow')) reads++
  })
  await enter(page, true)
  await expect(desk(page).button('交付度量')).toHaveCount(0)
  await page.goto(privateUrl + '/#/FLOW/flow')
  await expect(page.getByText('仅项目管理员和产品人员可以查看交付度量。')).toBeVisible()
  await expect(page.locator('.flow-report')).toHaveCount(0)
  expect(reads).toBe(0)
})
