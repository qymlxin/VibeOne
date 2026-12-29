import { createHash } from 'node:crypto'
import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { testKey } from '../tests/fixtures.ts'
import { desk } from './support.ts'
import { privateUrl } from './urls.ts'

async function audit(page: Page) {
  const report = await new AxeBuilder({ page })
    .include('[role=dialog]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(report.violations.map((v) => [v.id, v.nodes[0]?.failureSummary])).toEqual([])
  const overflow = await page
    .locator('.dialog,.ex-list,.ex-editor,.form-fields,.ex-copy')
    .evaluateAll((rows) =>
      rows.filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.className),
    )
  expect(overflow).toEqual([])
}
test('review selected DingTalk and Feishu excerpts before a single private draft and inspect local originals after adoption', async ({
  page,
}, info) => {
  const { dialog, button, click, submit } = desk(page)
  await page.goto(privateUrl + '/#/CLIP/inbox')
  await page.locator('.access form').waitFor()
  if (!(await page.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill(testKey('USER_CLIP_ADMIN'))
  await click('登录')
  await expect(page.locator('h1')).toHaveText('收件箱')
  const posts: string[] = [],
    external: string[] = []
  const origin = new URL(privateUrl).origin
  page.on('request', (r) => {
    if (r.url().endsWith('/draft') && r.method() === 'POST') posts.push(r.postData()!)
    if (new URL(r.url()).origin !== origin) external.push(r.url())
  })
  const ding = page.getByLabel('选择 张店长 的消息')
  await ding.check()
  await page.getByLabel('选择 ou_clip 的消息').check()
  await click('AI 整理')
  const send = button('发送至企业接口'),
    consent = dialog.getByRole('checkbox')
  const first = button('选择片段 · 第 1 条'),
    second = button('选择片段 · 第 2 条')
  const editor = dialog.getByRole('textbox')
  const copies = dialog.locator('.ex-copy')
  const expected = ['〔已省略〕门店经理能导出账单🔒。', '保留退款行。〔已省略〕金额显示为负数。']
  await consent.check()
  await first.focus()
  await page.keyboard.press('Enter')
  await expect(editor).toBeFocused()
  await expect(editor).not.toBeEditable()
  await expect(consent).not.toBeChecked()
  await expect(send).toBeDisabled()
  await expect(second).toBeDisabled()
  await click('排除选区')
  await expect(dialog.getByRole('alert')).toContainText('先在本地原文')
  await editor.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 0))
  for (let i = 0; i < 8; i++) await page.keyboard.press('Shift+ArrowRight')
  await page.keyboard.press('Tab')
  await expect(button('仅保留选区')).toBeFocused()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(copies.first()).toHaveText(expected[0]!)
  await audit(page)
  await dialog.screenshot({ path: info.outputPath('edit.png') })
  await click('完成')
  await expect(first).toBeFocused()
  await second.click()
  await editor.evaluate((el: HTMLTextAreaElement) => {
    const hidden = '电话 XT24。'
    const offset = el.value.indexOf(hidden)
    el.setSelectionRange(offset, offset + hidden.length)
  })
  await click('排除选区')
  await click('完成')
  await expect(second).toBeFocused()
  await expect(copies).toHaveText(expected)
  await page.keyboard.press('Escape')
  await click('切换主题')
  await page.setViewportSize({ width: 320, height: 730 })
  await click('AI 整理')
  await expect(copies).toHaveText(expected)
  await expect(consent).not.toBeChecked()
  await expect(dialog).not.toContainText(/XT24|DD42/)
  await audit(page)
  await consent.check()
  await dialog.screenshot({ path: info.outputPath('copies-narrow.png') })
  expect(posts).toEqual([])
  await send.click()
  await expect(dialog.getByRole('heading')).toContainText('从收件创建需求')
  expect(posts).toHaveLength(1)
  expect(posts[0]).not.toMatch(/DD42|XT24|张店长|门店经理|金额显示/)
  expect(JSON.parse(posts[0]!).excerpts.sha256).toEqual(
    createHash('sha256').update(JSON.stringify(expected)).digest('hex'),
  )
  await page.keyboard.press('Escape')
  await page.reload()
  await click('我的草稿')
  await click('继续核对')
  await dialog.locator('.draft-readout > summary').click()
  await expect(copies).toHaveText(expected)
  await click('发送副本 2')
  await expect(dialog.locator('.draft-claims .original-row p')).toHaveText(expected[1]!)
  await audit(page)
  await dialog.screenshot({ path: info.outputPath('draft-narrow.png') })
  await submit('创建需求')
  await expect(page).toHaveURL(/#\/CLIP\/work\/CLIP-\d+/)
  await page.setViewportSize({ width: 1340, height: 960 })
  await click('查看建单草稿')
  await expect(copies).toHaveText(expected)
  const sources = dialog.locator('.draft-originals')
  await expect(sources.locator('.original-row').first()).not.toBeVisible()
  await sources.locator('summary').click()
  await expect(sources).toContainText('工号 DD42')
  await expect(sources).toContainText('电话 XT24')
  await audit(page)
  await dialog.screenshot({ path: info.outputPath('adopted.png') })
  expect(posts).toHaveLength(1)
  expect(external).toEqual([])
})
