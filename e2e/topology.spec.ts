import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { desk } from './support.ts'
import { privateUrl } from './urls.ts'
import { testKey } from '../tests/fixtures.ts'

test('a shared resource traces two environments, browser history, manual evidence and the reviewed editor', async ({
  page,
}, info) => {
  const { button, click, dialog } = desk(page)
  const writes: string[] = []
  await page.goto('/#/VO/resources')
  await expect(button('资源依赖')).toBeVisible()
  page.on('request', (r) => {
    if (r.method() !== 'GET') writes.push(r.url())
  })
  await click('查看依赖 共享存储就绪检查')
  await expect(page.locator('h1')).toHaveText('资源依赖')
  await expect(button('关联发布环境 2')).toBeVisible()
  await expect(page.locator('.map-row')).toHaveCount(2)
  await expect(page.locator('.map-row').first()).toContainText('间接依赖')
  const scan = async () => {
    const result = await new AxeBuilder({ page }).include('.resource-map').analyze()
    expect(
      result.violations.map((v) => [v.id, v.nodes[0]?.target, v.nodes[0]?.failureSummary]),
    ).toEqual([])
  }
  await scan()
  await page.screenshot({ path: info.outputPath('topology-wide.png') })
  await click('切换主题')
  await scan()
  await page.getByRole('button', { name: /应用健康端点.*portal.*周衡.*手动/ }).focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#\/VO\/topology\/portal$/)
  await expect(page.locator('.map-center')).toContainText('应用健康端点')
  await expect(button('关联发布环境 1')).toBeVisible()
  await page.goBack()
  await expect(page.locator('.map-center')).toContainText('共享存储就绪检查')
  await click('全部使用方 2')
  await expect(page.locator('.map-row')).toHaveCount(2)
  await page.setViewportSize({ width: 320, height: 790 })
  expect(
    await page.locator('main').evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
  ).toBeTruthy()
  await page.screenshot({ path: info.outputPath('topology-narrow.png') })
  expect(writes).toEqual([])
  await click('资源检查')
  await click('立即检查')
  await expect(page.locator('.asset')).toContainText('HTTP 200')
  await click('资源依赖')
  await expect(page.locator('.map-center')).toContainText('手动 健康')
  await click('配置资源依赖')
  await expect(page.getByRole('button', { name: /^基础设施/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await page
    .locator('.connection-edit')
    .filter({ hasText: /portal · 1/ })
    .getByRole('button', { name: '替换' })
    .click()
  await expect(dialog.locator('[name=dependsOn]')).toHaveValue('shared-data')
  await dialog.locator('[name=dependsOn]').fill('portal')
  await click('加入方案')
  await expect(dialog.getByRole('alert')).toContainText('不能依赖自身')
  await dialog.locator('[name=dependsOn]').fill('missing')
  await click('加入方案')
  await click('核对方案 1')
  await expect(page.getByText(/资源依赖 portal 缺少 missing/)).toBeVisible()
  await expect(button('下载接入方案')).toHaveCount(0)
})
test('read-only navigation displays current monitor status without loading configuration', async ({
  page,
}) => {
  const { button, click } = desk(page)
  await page.goto(privateUrl + '/#/WATCH/topology/orders')
  await page.locator('.access form').waitFor()
  if (!(await page.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill(testKey('USER_WATCH_VIEWER'))
  await click('登录')
  await expect(page.locator('.map-center')).toContainText('巡检 异常')
  await expect(button('配置资源依赖')).toHaveCount(0)
  await click('巡检事件')
  await expect(page.locator('.incident')).toContainText('订单服务')
  await page.goto('/#/LAB/topology')
  await expect(page.locator('.resource-map')).toContainText('资源目录还是空的')
  await page.goto('/#/VO/topology/gone')
  await click('查看现有资源')
  await expect(page.locator('.map-center')).toContainText('应用健康端点')
})
