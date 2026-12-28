import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { randomUUID } from 'node:crypto'
import { desk } from './support.ts'
import { privateUrl } from './urls.ts'
import { sampleBrief, testKey } from '../tests/fixtures.ts'

const api = privateUrl + '/api/projects/HANDOFF/'
const route = privateUrl + '/#/HANDOFF/'
const person = 'handoff_dev'
async function enter(page: Page, role: string, path: string) {
  const { click } = desk(page)
  await page.goto(route + path)
  await page.locator('.access form').waitFor()
  if (!(await page.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill(testKey('USER_HANDOFF_' + role))
  await click('登录')
  await expect(page.locator('main')).toBeVisible()
}
async function send(page: Page, data: object, path = 'commands') {
  const response = await page.request.post(api + path, {
    headers: {
      Authorization: 'Bearer ' + testKey('USER_HANDOFF_ADMIN'),
      'Idempotency-Key': randomUUID(),
    },
    data,
  })
  expect(response.status(), await response.text()).toBe(200)
  return response.json()
}
async function invite(page: Page, name: string) {
  const { id, code } = await send(
    page,
    { action: 'invite', request: randomUUID(), roles: ['developer'], name },
    'members',
  )
  const redeemed = await page.request.post(privateUrl + '/api/invitations/redeem', {
    headers: { 'X-VibeOne': 'web', Origin: privateUrl },
    data: { code },
  })
  expect(redeemed.status()).toBe(200)
  return String(id)
}
async function create(page: Page, title: string, owner: string) {
  const { id } = await send(page, {
    type: 'requirement.create',
    value: { ...sampleBrief, title, owner },
    items: [],
  })
  return String(id)
}
async function fit(page: Page) {
  const issues = await page
    .locator(
      'main,.queue-head,.queue-head>.row,.dialog,.dir-person,.dir-actions,.oh-panel,.oh-slot,.oh-actions,.oh-heading,.oh-item,.oh-list,.oh-controls,.oh-field',
    )
    .evaluateAll((rows) =>
      rows.filter((r) => r.scrollWidth > r.clientWidth + 1).map((r) => r.className),
    )
  expect(issues).toEqual([])
}
async function scan(page: Page, selector = '[role=dialog]') {
  const report = await new AxeBuilder({ page })
    .include(selector)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(
    report.violations.map((v) => [v.id, v.nodes[0]?.target, v.nodes[0]?.failureSummary]),
  ).toEqual([])
}

test('member access is revoked first and a lost batch response can be retried safely', async ({
  page,
}, info) => {
  const { dialog, button, click } = desk(page)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const name = '马子榆'
  const from = await invite(page, name)
  const id = await create(page, '交易流水导出', from)
  await send(page, { type: 'requirement.confirm', id, version: 1 })
  await send(page, {
    type: 'task.import',
    id,
    version: 2,
    items: [{ title: '增加导出接口', role: 'backend', after: [] }],
    owner: from,
  })
  const next = await create(page, '月度销售汇总', from)
  await enter(page, 'ADMIN', 'members')
  const row = page.getByRole('article', { name })
  await expect(row).toContainText('可用')
  for (const width of [320, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await fit(page)
  }
  expect(
    await row
      .locator('.dir-actions')
      .evaluate(
        (e) =>
          new Set(
            [...e.children].map((x) =>
              Math.round(x.getBoundingClientRect().y + x.getBoundingClientRect().height / 2),
            ),
          ).size,
      ),
  ).toBe(1)
  await page.screenshot({ path: info.outputPath('handover-directory.png') })
  await row.getByRole('button', { name: '停用' }).click()
  await click('确认停用')
  await expect(row).toContainText('已停用')
  await button('查看' + name + '的交接工作').focus()
  await page.keyboard.press('Enter')
  await expect(dialog.getByLabel('查看范围')).toHaveValue(from)
  await expect(dialog.locator('.oh-slot')).toHaveCount(3)
  await expect(dialog.getByText('成员已不可用')).toHaveCount(3)
  await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(0)
  await fit(page)
  await scan(page)
  await page.screenshot({ path: info.outputPath('handover-disabled.png') })
  for (const slot of await dialog.getByRole('checkbox').all()) {
    await slot.focus()
    await page.keyboard.press('Space')
  }
  await click('核对交接 3 项')
  const recipient = dialog.getByLabel('接手人')
  await expect(recipient.locator('option')).toHaveCount(3)
  await expect(recipient).toHaveValue('')
  await recipient.selectOption(person)
  await expect(button('确认交接 3 项')).toBeDisabled()
  await dialog.getByLabel('交接原因').fill('团队轮岗，陆工接手')
  await fit(page)
  await scan(page)
  const writes: string[] = []
  await page.route(api + 'commands', async (route) => {
    const req = route.request()
    if (req.postDataJSON()?.type !== 'requirement.handover') return route.continue()
    writes.push(req.headers()['idempotency-key']!)
    if (writes.length > 1) return route.continue()
    expect((await route.fetch()).status()).toBe(200)
    await route.abort('failed')
  })
  await click('确认交接 3 项')
  await expect(dialog.getByRole('alert')).toContainText('原样重试')
  await click('确认交接 3 项')
  await expect(dialog).toContainText('已交接 3 项职责给 陆工')
  expect(writes).toHaveLength(2)
  expect(writes[0]).toBe(writes[1])
  await click('继续交接')
  await expect(dialog).toContainText('此范围没有未完成的职责')
  await dialog.getByLabel('查看范围').selectOption(person)
  await expect(dialog.locator('.oh-slot')).toHaveCount(3)
  await dialog.locator('.oh-title').filter({ hasText: id }).click()
  await expect(page).toHaveURL(route + 'work/' + id + '/overview')
  await expect(page.locator('.meta')).toContainText('陆工')
  await page.goto(route + 'work/' + next + '/activity')
  await expect(page.getByText('交接工作', { exact: true })).toHaveCount(1)
  await expect(page.locator('main')).toContainText('团队轮岗，陆工接手')
  expect(errors).toEqual([])
})

test('dark phone work pool reaches a departed coordinator, then detects concurrent edits before confirmation', async ({
  page,
}, info) => {
  const { dialog, click, button } = desk(page)
  const from = await invite(page, '待交接成员')
  const id = await create(page, '手动核对原负责人', from)
  await send(page, { action: 'disable', id: from, version: 2 }, 'members')
  await enter(page, 'PRODUCT', 'work/' + id + '/overview')
  await click('切换主题')
  await page.setViewportSize({ width: 320, height: 740 })
  await expect(page.locator('.oh-warning')).toHaveText('部分负责人不可用或权限不符。')
  await click('编辑需求')
  const owner = dialog.locator('select[name=owner]')
  await expect(owner).toHaveValue('')
  await expect(owner).toContainText('原负责人已不可用')
  await expect(owner).not.toContainText('交接观察者')
  await page.keyboard.press('Escape')
  await click('交接')
  await expect(dialog.getByLabel('查看范围')).toHaveValue('@item')
  await expect(dialog).toContainText(id)
  await fit(page)
  await page.keyboard.press('Escape')
  await expect(button('交接')).toBeFocused()
  await click('返回列表')
  await fit(page)
  await page.screenshot({ path: info.outputPath('handover-pool.png') })
  await click('工作交接')
  await expect(dialog.getByLabel('查看范围')).toHaveValue('')
  const choice = dialog.locator('.oh-item').filter({ hasText: id }).getByRole('checkbox')
  await choice.check()
  await scan(page)
  await click('核对交接 1 项')
  await dialog.getByLabel('接手人').selectOption('handoff_qa')
  await dialog.getByLabel('交接原因').fill('核对变化')
  await send(page, { type: 'requirement.ask', id, version: 1, question: '核对哪些字段？' })
  await click('确认交接 1 项')
  await expect(dialog.getByRole('alert')).toContainText('内容已更新')
  await expect(button('确认交接 1 项')).toBeDisabled()
  await dialog.getByRole('alert').scrollIntoViewIfNeeded()
  await fit(page)
  await scan(page)
  await page.screenshot({ path: info.outputPath('handover-dark.png') })
  await click('刷新清单')
  await expect(choice).not.toBeChecked()
  await choice.check()
  await click('核对交接 1 项')
  await dialog.getByLabel('接手人').selectOption('handoff_qa')
  await dialog.getByLabel('交接原因').fill('核对问题后交接')
  await click('确认交接 1 项')
  await expect(dialog).toContainText('已交接 1 项职责给 陆评审')
  await fit(page)
  await click('完成')
  await expect(button('工作交接')).toBeFocused()
  await page.goto(route + 'work/' + id + '/overview')
  await expect(page.locator('.meta')).toContainText('陆评审')
  await expect(page.locator('.oh-warning')).toHaveCount(0)
})

test('moving the last personal assignment retains the receipt', async ({ page }) => {
  const { click, dialog } = desk(page)
  const id = await create(page, '由他人接手', 'handoff_product')
  await enter(page, 'PRODUCT', 'work')
  await click('我负责')
  await expect(page.locator('.queue .item')).toHaveCount(1)
  await expect(page.locator('main h1')).toHaveText('由他人接手')
  await click('交接')
  await expect(dialog).toContainText(id)
  await dialog.getByRole('checkbox').check()
  await click('核对交接 1 项')
  await dialog.getByLabel('接手人').selectOption(person)
  await dialog.getByLabel('交接原因').fill('转让个人任务')
  await click('确认交接 1 项')
  await expect(dialog).toContainText('已交接 1 项职责给 陆工')
  await expect(page.locator('.queue')).toContainText('暂无我负责的工作')
  await click('完成')
  await expect(dialog).toBeHidden()
})

test('a viewer sees responsibility warnings and cannot initiate a transfer', async ({ page }) => {
  const { button } = desk(page)
  const from = await invite(page, '归档成员')
  const id = await create(page, '只读核对', from)
  await send(page, { action: 'disable', id: from, version: 2 }, 'members')
  await enter(page, 'VIEWER', 'work/' + id + '/overview')
  await expect(page.locator('.oh-warning')).toBeVisible()
  await expect(button('工作交接')).toHaveCount(0)
  await expect(button('交接')).toHaveCount(0)
  await expect(button('编辑需求')).toHaveCount(0)
})
