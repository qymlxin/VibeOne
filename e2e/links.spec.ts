import { test, expect } from '@playwright/test'
import { desk } from './support.ts'

test('product can follow up a frozen scope, retry the list and navigate back by keyboard', async ({
  page,
}, info) => {
  const { click, button, fill, submit, dialog } = desk(page)
  const source = '/#/VO/work/VO-120/overview'
  const label = '在现有下载记录里提供按日期筛选'
  await page.setViewportSize({ width: 320, height: 740 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto(source)
  const create = button('新建跟进')
  await create.focus()
  await page.keyboard.press('Enter')
  await expect(dialog).toContainText('VO-120 · 版本')
  await expect(dialog.locator('[name=title]')).toHaveValue('')
  await expect(dialog.locator('[name=criteria]')).toHaveValue('')
  await dialog.locator('[type=submit]').click()
  await expect(dialog.locator('[name=followReason]')).toBeFocused()
  await expect(dialog).toBeInViewport({ ratio: 0.9 })
  await page.keyboard.press('Escape')
  await expect(create).toBeFocused()
  await click('新建跟进')
  await fill('followReason', '增加查找历史记录的场景')
  await fill('title', label)
  await fill('description', '运营希望复查已下载的报表')
  await fill('criteria', '可以按下载日期筛选')
  await submit('创建跟进需求')
  await expect(page.getByRole('heading', { name: label, exact: true })).toBeVisible()
  await expect(page.locator('.overview article')).toContainText('0 / 0')
  await expect(create).toHaveCount(0)
  await page.reload()
  const card = page.locator('.follow-panel .follow-row')
  await expect(card).toContainText('原需求 · VO-120')
  await expect(card).toContainText('增加查找历史记录的场景')
  await card.click()
  await expect(page).toHaveURL(source)
  await expect(page.locator('.meta .status')).toHaveText('已交付')
  await expect(card).toContainText(label)
  await card.scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('related-mobile.png') })
  await page.route(
    '**/VO-120/links?**',
    (route) => route.fulfill({ status: 503, json: { message: '关联服务暂时不可用' } }),
    { times: 1 },
  )
  const more = button('查看全部关联（1）')
  await more.click()
  await expect(dialog.getByRole('alert')).toContainText('关联服务暂时不可用')
  await click('重新加载')
  await expect(dialog.locator('.follow-row')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(more).toBeFocused()
  await page.setViewportSize({ width: 1350, height: 870 })
  await page.emulateMedia({ colorScheme: 'light' })
  await more.click()
  await dialog.getByRole('button', { name: /跟进项/ }).press('Enter')
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('heading', { name: label, exact: true })).toBeVisible()
  await expect(card).toContainText('原需求 · VO-120')
})
