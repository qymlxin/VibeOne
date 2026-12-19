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
test('a failed company draft stays private, blocks resubmission and can be discarded without dismissing intake', async ({
  page,
}) => {
  await login(page)
  const { button, click, dialog } = desk(page)
  const posts: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/draft')) posts.push(r.postDataJSON().request)
  })
  await page.getByLabel('选择 何钰 的消息').check()
  await click('AI 整理')
  const send = button('发送至企业接口')
  await expect(send).toBeDisabled()
  await dialog.getByRole('checkbox').check()
  await send.click()
  await expect(dialog.getByRole('alert')).toBeFocused()
  await expect(dialog).not.toContainText('private draft upstream error')
  await expect(send).toBeDisabled()
  await page.keyboard.press('Escape')
  await click('我的草稿')
  await expect(dialog).toContainText('请求失败')
  await dialog.locator('.draft-trace summary').focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  await expect(dialog.locator('.draft-trace code')).toBeFocused()
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(posts[0])
  await click('丢弃')
  await click('保留')
  await click('丢弃')
  await click('确认丢弃')
  await expect(dialog).toContainText('暂无个人草稿')
  await expect(dialog.getByRole('status')).toContainText('草稿已丢弃，原始收件已保留')
  await page.keyboard.press('Escape')
  await expect(page.getByLabel('选择 何钰 的消息')).toBeChecked()
  expect(posts).toHaveLength(1)
})
test('recover a reviewed draft after reload and compare the original sources with a manually amended definition', async ({
  page,
}, info) => {
  await login(page)
  const { button, click, dialog, fill, submit } = desk(page)
  const posts: string[] = []
  const external: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/draft')) posts.push(r.postDataJSON().request)
    if (r.url().includes('draft.team.example')) external.push(r.url())
  })
  await page
    .locator('.intake')
    .filter({ hasText: '方雪' })
    .getByRole('button', { name: '同会话' })
    .click()
  await click('选择本页 2 条')
  await click('AI 整理')
  await expect(dialog).toContainText('https://draft.team.example')
  await expect(dialog).not.toContainText('/v1/intake')
  await expect(dialog).not.toContainText('另一会话')
  await expect(button('发送至企业接口')).toBeDisabled()
  await scan(page, '[role=dialog]')
  await dialog.getByRole('checkbox').focus()
  await page.keyboard.press('Space')
  await page.screenshot({ path: info.outputPath('consent.png') })
  await click('发送至企业接口')
  await expect(dialog.getByRole('heading')).toContainText('从收件创建需求')
  await expect(dialog.locator('textarea[name=questions]')).toHaveValue('金额是否保留两位小数？')
  await page.keyboard.press('Escape')
  await expect(button('我的草稿')).toBeFocused()
  await page.reload()
  await click('我的草稿')
  await expect(dialog).toContainText('按门店导出账单')
  await scan(page, '[role=dialog]')
  await click('继续核对')
  await dialog.locator('.draft-readout > summary').focus()
  await page.keyboard.press('Enter')
  await click('原文 2')
  await expect(dialog.locator('.draft-claims .original-row')).toContainText('退款行')
  await scan(page, '.draft-readout')
  await fill('title', '门店账单下载与退款核对')
  await fill('criteria', '本店经理只能导出所属门店的账单')
  await fill('questions', '')
  await submit('创建需求')
  await expect(page).toHaveURL(/#\/INTAKE\/work\/INTAKE-\d+/)
  await expect(button('查看建单草稿')).toBeVisible()
  await click('切换主题')
  await page.setViewportSize({ width: 320, height: 712 })
  await click('查看建单草稿')
  await expect(dialog).toContainText('按门店导出账单')
  await expect(dialog).toContainText('保留退款负数')
  await expect(dialog).not.toContainText('本店经理只能导出所属门店的账单')
  await dialog.locator('.draft-trace summary').click()
  await expect(dialog.locator('.draft-trace code')).toHaveText(posts[0]!)
  await click('原文 1')
  await expect(dialog.locator('.original-row:visible')).toContainText('门店经理')
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy()
  const sourceToggle = dialog.locator('.draft-originals > summary')
  await sourceToggle.scrollIntoViewIfNeeded()
  expect(
    await sourceToggle.evaluate((el) => {
      const rect = el.getBoundingClientRect()
      return el.contains(
        document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2),
      )
    }),
  ).toBe(true)
  await page.screenshot({ path: info.outputPath('adopted-narrow.png') })
  await scan(page, '[role=dialog]')
  expect(posts).toHaveLength(1)
  expect(external).toEqual([])
})
