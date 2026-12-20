import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { testKey } from '../tests/fixtures.ts'
import { desk } from './support.ts'
import { privateUrl } from './urls.ts'
async function enter(page: Page, who: 'ADMIN' | 'VIEWER') {
  await page.goto(privateUrl + '/#/WATCH/resources')
  await page.locator('.access form').waitFor()
  if (!(await page.getByLabel('访问密钥').isVisible())) await desk(page).click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill(testKey('USER_WATCH_' + who))
  await desk(page).click('登录')
  await expect(page.locator('.monitor-band')).toBeVisible()
}
async function scan(page: Page, selector: string) {
  const check = await new AxeBuilder({ page }).include(selector).analyze()
  expect(check.violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([])
}
test('a monitor can be paused, retried, reloaded and resumed without resolving the active incident', async ({
  page,
}, info) => {
  await enter(page, 'ADMIN')
  const { click, button, dialog } = desk(page)
  const latest = page.locator('.monitor-band')
  await expect(latest).toContainText('事件处理中')
  for (const [mode, width] of [
    ['light', 1280],
    ['dark', 320],
  ] as const) {
    await page.setViewportSize({ width, height: 800 })
    await page.evaluate((m) => (document.documentElement.dataset.theme = m), mode)
    await scan(page, '.monitor-band')
    await button('订单服务 · 巡检详情').focus()
    await page.keyboard.press('Enter')
    await expect(dialog).toContainText('HTTP 503')
    await expect(dialog).toContainText('35 ms')
    await scan(page, '[role=dialog]')
    expect(
      await dialog.locator('.form-fields').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true)
    await page.screenshot({ path: info.outputPath('monitor-' + mode + '.png') })
    await page.keyboard.press('Escape')
  }
  await click('订单服务 · 巡检详情')
  await click('暂停巡检')
  await dialog.getByLabel('暂停时长').selectOption('15')
  await dialog.getByLabel('维护原因').fill('预定升级')
  await page.route('**/api/projects/WATCH/commands', (r) => r.abort(), { times: 1 })
  await click('确认暂停')
  await expect(dialog.getByRole('alert')).toBeFocused()
  await expect(dialog.getByLabel('维护原因')).toHaveValue('预定升级')
  await click('确认暂停')
  await expect(latest).toContainText('维护中')
  await page.reload()
  await expect(latest).toContainText('维护中')
  await click('订单服务 · 巡检详情')
  await expect(dialog).toContainText('预定升级')
  await click('恢复巡检')
  await click('确认恢复')
  await expect(latest).toContainText('事件待恢复')
  await click('订单服务 · 巡检详情')
  await click('查看运维事件')
  await expect(page.locator('.incident')).toContainText('等待定时巡检确认持续恢复')
  await expect(button('解决')).toHaveCount(0)
  await expect(button('认领')).toBeVisible()
})
test('viewer can inspect periodic results and cannot change the schedule', async ({ page }) => {
  await enter(page, 'VIEWER')
  const { click, button, dialog } = desk(page)
  await click('订单服务 · 巡检详情')
  await expect(dialog).toContainText('HTTP 503')
  await expect(button('暂停巡检')).toHaveCount(0)
  await expect(button('恢复巡检')).toHaveCount(0)
})

test('a monitor plan requires an existing resource and no new service credential', async ({
  page,
}) => {
  await page.goto('/#/VO/connections')
  const { click, dialog, fill, submit, button } = desk(page)
  await page.getByLabel('搜索接入项').fill('定时巡检')
  await click('添加定时巡检')
  await fill('id', 'portal')
  await fill('recoveries', '11')
  await click('加入方案')
  await expect(dialog.getByRole('alert')).toContainText('1 至 10')
  await fill('recoveries', '3')
  await dialog.getByLabel('检查间隔').selectOption('300')
  await submit('加入方案')
  await click('核对方案 1')
  await expect(page.locator('.connection-review')).toContainText('0 份')
  await page.getByLabel('我已核对变更范围与目标').check()
  await expect(button('下载接入方案')).toBeEnabled()
})
