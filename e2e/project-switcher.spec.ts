import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { freshUrl } from './urls.ts'
import { desk } from './support.ts'
const api = '/api/session/project-notices'
async function fit(page: Page) {
  const issues = await new AxeBuilder({ page })
    .include('.dialog')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(issues.violations).toEqual([])
  expect(
    await page
      .locator('.dialog,.ps-list li,.ps-picker,.ps-project,.ps-bell')
      .evaluateAll((nodes) =>
        nodes.filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.className),
      ),
  ).toEqual([])
}
test('the project switcher reads a page only on demand and both destinations preserve receipts', async ({
  page,
}, info) => {
  const reads: string[] = []
  page.on('request', (r) => {
    const url = new URL(r.url())
    if (url.pathname === api) reads.push(url.searchParams.get('ids')!)
  })
  await page.goto(freshUrl + '/#/VO/work/VO-128/overview')
  const { dialog, button } = desk(page)
  const trigger = page.locator('.project')
  await expect(trigger).toBeVisible()
  expect(reads).toEqual([])
  const pending = page.waitForResponse((r) => r.url().includes(api))
  await trigger.focus()
  await page.keyboard.press('Enter')
  const response = await pending
  expect(response.ok()).toBe(true)
  const [{ unread }] = await response.json()
  expect(unread).toBeGreaterThan(0)
  const open = button('打开 VO 的通知，' + unread + ' 条未读')
  await expect(open).toBeVisible()
  await expect(dialog.locator('.ps-list li').first()).toContainText('事件')
  await expect(button('打开 LAB 的通知，0 条未读')).toBeVisible()
  await fit(page)
  await page.screenshot({ path: info.outputPath('switcher.png') })
  await page.getByLabel('搜索项目名称或编号').fill('不存在的项目')
  await expect(dialog.locator('.ps-list li')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  expect(reads).toEqual(['VO,LAB'])
  await trigger.click()
  await button('打开 LAB 的通知，0 条未读').click()
  await expect(page).toHaveURL(freshUrl + '/#/LAB/notifications')
  await expect(page.locator('.nt-list')).toContainText('暂无通知')
  await trigger.click()
  await expect(dialog.locator('.ps-project').first()).toContainText('空白项目')
  await open.focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(freshUrl + '/#/VO/notifications')
  await expect(page.locator('.nt-segment button').nth(1).locator('b')).toHaveText(String(unread))
  await trigger.click()
  await dialog.getByRole('button', { name: /空白项目/ }).click()
  await expect(page.locator('.queue .empty')).toBeVisible()
})
test('a dark narrow switcher never shows stale or malformed counts and can recover', async ({
  page,
}, info) => {
  const { click, dialog, button } = desk(page)
  await page.goto(freshUrl + '/#/VO/work/VO-128/overview')
  await click('切换主题')
  await page.setViewportSize({ width: 320, height: 768 })
  await click('返回列表')
  await click('导航菜单')
  await page.route('**' + api + '?*', (r) => r.fulfill({ json: [{ id: 'LAB', unread: 999 }] }), {
    times: 1,
  })
  await page.locator('.project').click()
  await expect(dialog).toContainText('未读数获取失败')
  await expect(button('打开 LAB 的通知')).toBeVisible()
  await expect(dialog).not.toContainText('999')
  await fit(page)
  await click('重新加载')
  await expect(button('打开 LAB 的通知，0 条未读')).toBeVisible()
  await page.route('**' + api + '?*', (r) => r.abort('failed'), { times: 1 })
  await click('刷新未读数')
  await expect(dialog).toContainText('未读数获取失败')
  await expect(button('打开 LAB 的通知，0 条未读')).toHaveCount(0)
  const search = page.getByLabel('搜索项目名称或编号')
  await search.fill('lab')
  await expect(search).toBeFocused()
  await expect(search).toHaveCSS('outline-style', 'none')
  await expect(dialog.locator('.ps-field')).not.toHaveCSS('box-shadow', 'none')
  await expect(button('打开 LAB 的通知，0 条未读')).toBeVisible()
  await expect(dialog.locator('.ps-list li')).toHaveCount(1)
  await fit(page)
  await page.screenshot({ path: info.outputPath('switcher-phone.png') })
  await click('打开 LAB 的通知，0 条未读')
  await expect(page.locator('.nt-list')).toContainText('暂无通知')
})
