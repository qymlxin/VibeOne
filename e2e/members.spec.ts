import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { desk } from './support.ts'
import { privateUrl } from './urls.ts'
import { testKey } from '../tests/fixtures.ts'

async function check(page: Page) {
  const result = await new AxeBuilder({ page }).analyze()
  expect(
    result.violations.map((v) => [
      v.id,
      v.nodes.slice(0, 2).map((n) => [n.target, n.failureSummary]),
    ]),
  ).toEqual([])
}
test('an administrator invites an isolated project member and revokes them in a second browser', async ({
  page,
  browser,
}) => {
  const { click, dialog, button } = desk(page)
  const context = await browser.newContext({
    viewport: { width: 390, height: 780 },
    colorScheme: 'dark',
    locale: 'zh-CN',
  })
  const guest = await context.newPage()
  const other = desk(guest)
  try {
    await page.goto(privateUrl + '/#/DIRECTORY/members')
    await click('改用个人访问密钥')
    await page.getByLabel('访问密钥').fill(testKey('USER_DIRECTORY_ADMIN'))
    await click('登录')
    await expect(button('邀请成员')).toBeVisible()
    await button('邀请成员').focus()
    await page.keyboard.press('Enter')
    await dialog.getByLabel('成员姓名').fill('本地工作成员')
    await expect(dialog.getByText('管理员', { exact: true })).toHaveCount(0)
    for (const width of [320, 768, 1280]) {
      await page.setViewportSize({ width, height: 680 })
      expect(await dialog.evaluate((n) => n.scrollWidth <= n.clientWidth + 1)).toBe(true)
    }
    await check(page)
    await click('生成邀请码')
    const code = await dialog.getByLabel('邀请码', { exact: true }).inputValue()
    expect(code).toMatch(/^vo_invite_/)
    await click('完成')
    await expect(button('邀请成员')).toBeFocused()
    await expect(page.getByRole('article', { name: '本地工作成员' })).toContainText('待加入')
    await guest.goto(privateUrl + '/#/DIRECTORY/work')
    await other.click('使用邀请码')
    await guest.getByLabel('邀请码', { exact: true }).fill('invalid')
    await other.click('领取个人密钥')
    await expect(guest.getByRole('alert')).toContainText('过期')
    await guest.getByLabel('邀请码', { exact: true }).fill(code)
    await other.click('领取个人密钥')
    const key = await guest.getByLabel('个人密钥', { exact: true }).inputValue()
    expect(key).toMatch(/^vo_member_/)
    await check(guest)
    await other.click('已保存，进入项目')
    await expect(guest.locator('main')).toBeVisible()
    await expect(guest).toHaveURL(/DIRECTORY\/work/)
    await expect(other.button('新建')).toHaveCount(0)
    await expect(other.button('成员与权限')).toHaveCount(0)
    const secrets = await guest.evaluate(() =>
      JSON.stringify([sessionStorage, localStorage, location.href]),
    )
    expect(secrets).not.toContain(key)
    expect(secrets).not.toContain(code)
    const person = page.getByRole('article', { name: '本地工作成员' })
    await page.reload()
    await person.getByRole('button', { name: '管理权限' }).click()
    await dialog.getByText('产品负责人', { exact: true }).click()
    await click('保存权限')
    await expect(person).toContainText('产品负责人')
    await guest.reload()
    await other.click('改用个人访问密钥')
    await guest.getByLabel('访问密钥').fill(key)
    await other.click('登录')
    await expect(other.button('新建')).toBeVisible()
    await person.getByRole('button', { name: '停用' }).click()
    await click('确认停用')
    await expect(person).toContainText('已停用')
    await guest.reload()
    await other.click('改用个人访问密钥')
    await guest.getByLabel('访问密钥').fill(key)
    await other.click('登录')
    await expect(guest.getByRole('alert')).toContainText('无效')
    await person.getByRole('button', { name: '重发邀请' }).click()
    await click('生成邀请码')
    expect(await dialog.getByLabel('邀请码', { exact: true }).inputValue()).not.toEqual(code)
    await click('完成')
    await page.getByLabel('搜索成员').fill('不存在的名字')
    await expect(button('清除筛选')).toBeVisible()
  } finally {
    await context.close()
  }
})
