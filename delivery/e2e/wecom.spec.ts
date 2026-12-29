import { readFile } from 'node:fs/promises'
import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { normalizePlan } from '../packages/contracts/connections.ts'
import { testKey } from '../tests/fixtures.ts'
import { desk } from './support.ts'
import { privateUrl } from './urls.ts'

async function login(page: Page, role: 'PRODUCT' | 'VIEWER' | 'ADMIN') {
  const unexpected: string[] = []
  page.on('request', (req) => {
    if (
      !req.url().startsWith(privateUrl + '/') ||
      /\/feedback|\/hooks|\/runs|\/drafts?\b/.test(req.url())
    )
      unexpected.push(req.url())
  })
  page.on('websocket', (ws) => unexpected.push(ws.url()))
  page.on('pageerror', (error) => unexpected.push(error.message))
  const { click } = desk(page)
  await page.goto(privateUrl + '/#/WECOM/inbox')
  await page.locator('.access form').waitFor()
  if (!(await page.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill(testKey('USER_WECOM_' + role))
  await click('登录')
  await expect(page.locator('h1')).toHaveText('收件箱')
  return unexpected
}
async function check(page: Page, selector = '[role=dialog]') {
  const overflow = await page
    .locator(
      'main,.content,.wc-proof,.wc-notice,.intake,.dialog,.connection-row,.connection-review',
    )
    .evaluateAll((nodes) =>
      nodes.filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.className),
    )
  expect(overflow).toEqual([])
  const result = await new AxeBuilder({ page })
    .include(selector)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(
    result.violations.map((v) => [v.id, v.nodes[0]?.target, v.nodes[0]?.failureSummary]),
  ).toEqual([])
}

test('group messages retain corporate and time evidence after an explicit merge, with no feedback route', async ({
  page,
}, info) => {
  const unexpected = await login(page, 'PRODUCT')
  const { button, click, dialog, fill, choose, submit } = desk(page)
  const rows = page.locator('.intake')
  await expect(rows).toHaveCount(3)
  await page.getByLabel('收件来源').selectOption('wecom')
  await expect(rows).toHaveCount(3)
  const item = rows.filter({ hasText: '按品类筛选' })
  await expect(item).toContainText('企业已核对')
  await expect(item.locator('.wc-proof time')).toHaveAttribute('datetime', /Z$/)
  await expect(page.locator('main')).not.toContainText(
    /重复投递|wr_orders|private_header|ignored quote/,
  )
  await check(page, '.intake')
  await page.screenshot({ path: info.outputPath('receipts.png') })
  await item.getByRole('button', { name: '同会话' }).focus()
  await page.keyboard.press('Enter')
  await expect(rows).toHaveCount(2)
  await expect(page.locator('.conversation-pill')).toBeFocused()
  await expect(rows.filter({ hasText: '私聊补充' })).toHaveCount(0)
  await click('选择本页 2 条')
  await click('合并建单')
  await expect(dialog).toContainText('保留 2 条原始消息')
  const description = await dialog.locator('[name=description]').inputValue()
  expect(description).toContain('按品类筛选')
  expect(description).toContain('实际完成时间')
  expect(description).not.toMatch(/私聊补充|aibot_|wr_orders|refund-date/)
  await choose('owner', 'wecom_product')
  await fill('title', '门店退款核对')
  await fill('criteria', '可以选择品类\n同时显示两项时间')
  await submit('创建需求')
  await expect(page).toHaveURL(/WECOM-1/)
  await expect(button('业务反馈')).toHaveCount(0)
  await page.locator('.source').click()
  await expect(dialog.locator('.wc-proof')).toHaveCount(2)
  await expect(dialog).toContainText('refund-date')
  await expect(dialog).toContainText('接收策略 #')
  await expect(dialog).not.toContainText(/wr_orders|private_header|ignored quote|temporary/)
  await check(page)
  await dialog.screenshot({ path: info.outputPath('source-details.png') })
  expect(unexpected).toEqual([])
})

test('readers can inspect limited evidence on a narrow dark screen without controls or rendered markup', async ({
  page,
}, info) => {
  const unexpected = await login(page, 'VIEWER')
  const { click, dialog } = desk(page)
  await click('切换主题')
  await page.setViewportSize({ width: 320, height: 780 })
  await page.getByLabel('收件来源').selectOption('wecom')
  const row = page.locator('.intake').filter({ hasText: '私聊补充' })
  await expect(row).toContainText('未附企业 ID')
  await expect(row).toContainText('未附发送时间')
  await expect(row.locator('.message strong')).toHaveCount(0)
  await expect(row.locator('.message')).toContainText('<strong>金额</strong>')
  await expect(page.locator('.intake input')).toHaveCount(0)
  await check(page, '.intake')
  await page.screenshot({ path: info.outputPath('limited-inbox.png') })
  const message = row.locator('.message')
  await message.focus()
  await page.keyboard.press('Enter')
  await expect(dialog.locator('.wc-proof code')).toHaveText('direct' + 'long'.repeat(62))
  await expect(dialog.locator('a')).toHaveCount(0)
  await check(page)
  await dialog.screenshot({ path: info.outputPath('limited-detail.png') })
  await page.keyboard.press('Escape')
  await expect(message).toBeFocused()
  expect(unexpected).toEqual([])
})

test('the administrator reviews a complete replacement with independent missing-field exceptions and no secret', async ({
  page,
}, info) => {
  const unexpected = await login(page, 'ADMIN')
  const { button, click, fill, dialog, submit } = desk(page)
  await page.goto(privateUrl + '/#/WECOM/integrations')
  const status = page.locator('.integration .wide-row').filter({ hasText: '企业微信' })
  await expect(status).toContainText('官方智能机器人 · 只读文本')
  await expect(status).toContainText('已配置')
  await expect(status).not.toContainText(/aibot_|ww_example|wr_orders|WECOM_TEST/)
  await page.goto(privateUrl + '/#/WECOM/connections/wecom')
  const row = page.locator('.connection-line').filter({ hasText: '企业微信' })
  await expect(row).toContainText('已接入')
  await row.getByRole('button', { name: '替换' }).click()
  await expect(dialog).toContainText('完整替换')
  await expect(dialog.locator('[name=botId]')).toHaveValue('')
  await expect(dialog.locator('[name=secret],[name=wsUrl],[name=feedback]')).toHaveCount(0)
  const corp = dialog.getByRole('checkbox', { name: '允许缺少企业 ID' })
  const time = dialog.getByRole('checkbox', { name: '允许缺少发送时间' })
  await expect(corp).not.toBeChecked()
  await expect(time).not.toBeChecked()
  await fill('corpId', 'ww_other')
  await fill('botId', 'aibot_other')
  await click('加入方案')
  await expect(dialog.getByRole('alert')).toContainText('至少授权')
  await expect(dialog.getByRole('alert')).toBeFocused()
  await fill('groups', 'wr_group *')
  await click('加入方案')
  await expect(dialog.getByRole('alert')).toContainText('通配符')
  await fill('groups', 'wr_group chen\nwr_group luo')
  await fill('directUsers', 'lin')
  await page.setViewportSize({ width: 320, height: 820 })
  await corp.focus()
  await page.keyboard.press('Space')
  await expect(corp).toBeChecked()
  await expect(time).not.toBeChecked()
  await check(page)
  await dialog.screenshot({ path: info.outputPath('wecom-setup.png') })
  await submit('加入方案')
  await click('核对方案 1')
  await expect(page.locator('.connection-review')).toContainText('VO_WECOM_WECOM_APP_')
  await expect(button('下载接入方案')).toBeDisabled()
  await page.getByLabel('我已核对变更范围与目标').check()
  const download = page.waitForEvent('download')
  await click('下载接入方案')
  const file = await download
  const raw = await readFile(await file.path(), 'utf8')
  await file.delete()
  expect(raw).not.toMatch(/secret|wsUrl|feedback|WECOM_TEST|wr_orders|aibot_test|test-only/)
  const plan = normalizePlan(JSON.parse(raw))
  expect(plan.project).toBe('WECOM')
  expect(plan.changes).toEqual([
    {
      action: 'replace',
      key: 'wecom',
      kind: 'wecom',
      values: {
        corpId: 'ww_other',
        botId: 'aibot_other',
        groups: 'wr_group chen\nwr_group luo',
        directUsers: 'lin',
        allowMissingCorp: 'yes',
        allowMissingTime: 'no',
      },
    },
  ])
  expect(unexpected).toEqual([])
})
