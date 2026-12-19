import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { desk } from './support.ts'
import { privateUrl } from './urls.ts'
import { testKey } from '../tests/fixtures.ts'

async function login(page: Page, viewer = false) {
  const { click } = desk(page)
  await page.goto(privateUrl + '/#/INTAKE/inbox')
  await page.locator('.access form').waitFor()
  if (!(await page.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
  await page
    .getByLabel('访问密钥')
    .fill(testKey(viewer ? 'USER_INTAKE_VIEWER' : 'USER_INTAKE_ADMIN'))
  await click('登录')
  await expect(page.locator('h1')).toHaveText('收件箱')
}
async function scan(page: Page, selector: string) {
  const report = await new AxeBuilder({ page })
    .include(selector)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(report.violations.map((v) => [v.id, v.nodes[0]?.failureSummary])).toEqual([])
}
test('collect visible messages from an exact conversation, preserving and editing a selection across filters', async ({
  page,
}, info) => {
  await login(page)
  const { button, click, dialog } = desk(page)
  const rows = page.locator('.intake')
  const term = page.getByPlaceholder('搜索消息、发件人或来源')
  await expect(rows).toHaveCount(3)
  await page.getByLabel('收件来源').selectOption('dingtalk')
  const first = rows.filter({ hasText: '程经理' })
  await first.getByRole('button', { name: '同会话' }).focus()
  await page.keyboard.press('Enter')
  await expect(rows).toHaveCount(2)
  await expect(page.getByText('另一会话的内部讨论')).toHaveCount(0)
  await expect(button('清除会话筛选 · 钉钉 · 采购与仓库')).toBeFocused()
  await scan(page, '.conversation-bar')
  await term.fill('门店')
  await expect(button('选择本页 1 条')).toBeVisible()
  await term.fill('')
  await click('选择本页 2 条')
  await click('清除会话筛选 · 钉钉 · 采购与仓库')
  await expect(page.getByLabel('收件来源')).toBeFocused()
  await page.getByLabel('选择 何钰 的消息').check()
  await click('切换主题')
  await page.setViewportSize({ width: 320, height: 740 })
  await click('已选 3 条')
  const selected = dialog.locator('.original-row')
  await expect(selected.first()).toContainText('门店经理')
  await expect(selected.nth(1)).toContainText('退款行')
  await expect(selected.last()).toContainText('另一会话')
  await click('移除第 3 条')
  await expect(button('移除第 2 条')).toBeFocused()
  await scan(page, '[role=dialog]')
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy()
  await page.screenshot({ path: info.outputPath('collection-narrow.png') })
  await page.keyboard.press('Escape')
  await expect(button('已选 2 条')).toBeFocused()
  await click('合并建单')
  await expect(dialog.locator('textarea[name=description]')).toHaveValue(
    '门店经理能导出账单\n\n退款行需要保留并显示负数',
  )
  await page.keyboard.press('Escape')
  await click('已选 2 条')
  await click('移除第 1 条')
  await click('移除第 1 条')
  await expect(dialog).toBeHidden()
  await expect(page.getByLabel('收件来源')).toBeFocused()
  await expect(page.locator('.selection')).toHaveCount(0)
})

test('readers can filter the same conversation but cannot triage it', async ({ page }) => {
  await login(page, true)
  const { button } = desk(page)
  await page
    .locator('.intake')
    .filter({ hasText: '另一会话' })
    .getByRole('button', { name: '同会话' })
    .click()
  await expect(page.locator('.intake')).toHaveCount(1)
  await expect(page.getByRole('button', { name: /选择本页/ })).toHaveCount(0)
  await expect(button('我的草稿')).toHaveCount(0)
  await expect(page.locator('.intake input')).toHaveCount(0)
})

test('the reviewed enterprise bot configuration has a fixed HTTPS endpoint, no model and no private credentials', async ({
  page,
}, info) => {
  const { button, click, dialog } = desk(page)
  const external: string[] = []
  await page.goto('/#/VO/connections/bot')
  await expect(page.locator('h1')).toHaveText('接入配置')
  const origin = new URL(page.url()).origin
  page.on('request', (r) => {
    if (new URL(r.url()).origin !== origin) external.push(r.url())
  })
  await page.getByLabel('搜索接入项').fill('整理')
  await click('添加需求整理机器人')
  await dialog.getByLabel('模型或推理接入点').fill('do-not-keep')
  await dialog.getByLabel('服务商').selectOption('enterprise')
  await expect(dialog.getByLabel('模型或推理接入点')).toHaveCount(0)
  await expect(dialog.locator('input')).toHaveCount(1)
  const url = dialog.getByLabel('企业整理服务地址')
  await url.fill('https://intake.example/triage?token=do-not-keep')
  await click('加入方案')
  await expect(dialog.getByRole('alert')).toContainText('服务地址')
  await expect(dialog.getByRole('alert')).toBeFocused()
  await url.fill('https://intake.example/v1/draft')
  await page.setViewportSize({ width: 320, height: 662 })
  expect(await dialog.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBeTruthy()
  await page.screenshot({ path: info.outputPath('draft-config.png') })
  await scan(page, '[role=dialog]')
  await click('加入方案')
  await click('核对方案 1')
  await page.locator('.connection-review summary').click()
  await expect(page.getByText('https://intake.example/v1/draft', { exact: true })).toBeVisible()
  await expect(page.getByText('单独提供', { exact: true })).toBeVisible()
  await expect(button('下载接入方案')).toBeDisabled()
  await page.getByLabel('我已核对变更范围与目标').check()
  const download = page.waitForEvent('download')
  await click('下载接入方案')
  const file = await download
  const reader = await file.createReadStream()
  let text = ''
  for await (const chunk of reader) text += chunk.toString()
  await file.delete()
  expect(text).not.toContain('do-not-keep')
  expect(JSON.parse(text).changes).toEqual([
    {
      key: 'bot',
      action: 'add',
      kind: 'bot',
      values: { provider: 'enterprise', url: 'https://intake.example/v1/draft' },
    },
  ])
  expect(external).toEqual([])
})
