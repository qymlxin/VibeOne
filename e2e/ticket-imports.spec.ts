import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { desk } from './support.ts'
import { privateUrl } from './urls.ts'
import { testKey } from '../tests/fixtures.ts'
import type { TicketRow } from '../packages/contracts/ticket-imports.ts'

const base = privateUrl + '/api/projects/MIGRATE/'
const inbox = privateUrl + '/#/MIGRATE/inbox'
async function enter(page: Page, role: string) {
  const { click } = desk(page)
  await page.goto(inbox)
  await page.locator('.access form').waitFor()
  if (!(await page.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill(testKey('USER_IMPORT_' + role))
  await click('登录')
  await expect(page.locator('h1')).toHaveText('收件箱')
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
async function fit(page: Page) {
  const overflow = await page
    .locator(
      'main,.content,.heading,.ti-root,.ti-tools,.ti-batch,.ti-history,.ti-map,.ti-record,.ti-top,.ti-actions,.dialog,.ti-file-wrap,.ti-root fieldset,.ti-local,.ti-provenance,.intake',
    )
    .evaluateAll((rows) =>
      rows.filter((r) => r.scrollWidth > r.clientWidth + 1).map((r) => r.className),
    )
  expect(overflow).toEqual([])
}
async function choose(page: Page, content: string | Buffer, name = 'vo-planning-原始工单.csv') {
  await page
    .getByLabel('选择 CSV 文件')
    .setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(content) })
}
async function saveAnother(page: Page, rows: TicketRow[]) {
  const headers = {
    Authorization: 'Bearer ' + testKey('USER_IMPORT_PRODUCT'),
    'Idempotency-Key': randomUUID(),
  }
  const review = await page.request.post(base + 'ticket-imports/preview', {
    headers,
    data: { rows },
  })
  expect(review.status()).toBe(200)
  const { token } = await review.json()
  const saved = await page.request.post(base + 'commands', {
    headers,
    data: { type: 'import.tickets', token, rows },
  })
  expect(saved.status()).toBe(200)
  return (await saved.json()).id
}

test('download, preview and retry a lost commit response, then manually create from the exact historical batch', async ({
  page,
}, info) => {
  await enter(page, 'PRODUCT')
  const { dialog, button, click, fill, submit } = desk(page)
  const calls: string[] = []
  const writes: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST') calls.push(request.url())
  })
  await page.route(base + 'commands', async (route) => {
    if (route.request().postDataJSON()?.type !== 'import.tickets') return route.continue()
    writes.push(route.request().headers()['idempotency-key']!)
    if (writes.length > 1) return route.continue()
    const applied = await route.fetch()
    expect(applied.status()).toBe(200)
    await route.abort('failed')
  })
  await button('导入工单').focus()
  await page.keyboard.press('Enter')
  await expect(dialog).toContainText('工单迁移验证 · MIGRATE')
  await expect(button('预览导入')).toBeDisabled()
  await click('导入记录')
  await expect(dialog).toContainText('暂无导入记录')
  await click('导入 CSV')
  let example = ''
  for (const [label, file] of [
    ['模板', 'template'],
    ['样例', 'example'],
  ] as const) {
    const download = page.waitForEvent('download')
    await click('下载' + label)
    const item = await download
    expect(item.suggestedFilename()).toBe('vibeone-tickets-' + file + '.csv')
    const csv = await readFile(await item.path(), 'utf8')
    expect(csv.startsWith('\ufeff来源系统,工单编号,标题,正文,提交人,原创建时间\r\n')).toBeTruthy()
    if (file === 'template') expect(csv.split('\r\n')).toHaveLength(2)
    else example = csv
    await item.delete()
  }
  await choose(page, Buffer.from([255, 255]))
  await expect(dialog.getByRole('alert')).toContainText('UTF-8')
  await choose(page, '编号,标题,来源\n1,"多\n行",A\n,无编号,A')
  await expect(dialog.getByRole('alert')).toContainText('第 4 行')
  await expect(button('预览导入')).toBeDisabled()
  await choose(page, example)
  await expect(dialog.locator('.ti-local')).toContainText('00071')
  await fit(page)
  await scan(page)
  await page.screenshot({ path: info.outputPath('import-mapping.png') })
  expect(calls).toEqual([])
  await click('预览导入')
  await expect(button('新增 2')).toBeVisible()
  await dialog.locator('summary').first().click()
  await expect(dialog).toContainText('按"门店"汇总')
  await expect(button('确认导入 2 条')).toBeDisabled()
  await dialog.getByRole('checkbox').focus()
  await page.keyboard.press('Space')
  await fit(page)
  await scan(page)
  await click('确认导入 2 条')
  await expect(dialog.getByRole('alert')).toContainText('原样重试')
  await click('确认导入 2 条')
  await expect(dialog).toContainText('已导入 2 条，跳过 0 条')
  expect(writes).toHaveLength(2)
  expect(writes[0]).toMatch(/^[\da-f-]{36}$/)
  expect(writes[1]).toEqual(writes[0])
  const batch = await dialog.locator('.ti-finish code').innerText()
  await click('查看本批收件')
  const rows = page.locator('.intake')
  await expect(rows).toHaveCount(2)
  await expect(page.locator('.ti-batch')).toContainText(batch)
  await expect(page.getByLabel('收件来源')).toHaveValue('csv')
  await expect(rows.first()).toContainText('历史工单')
  await expect(rows.first()).toContainText('旧客服 · 00071')
  await expect(rows.first()).toContainText('原创建时间 2025-04-03 · CSV 第 2 行')
  await expect(rows.last()).toContainText('CSV 第 3 行')
  await expect(button('同会话')).toHaveCount(0)
  await fit(page)
  await scan(page, 'main')
  await page.screenshot({ path: info.outputPath('import-batch.png') })
  await page.getByLabel('选择 周雯 的消息').check()
  await page.getByLabel('选择 胡宇 的消息').check()
  await click('合并建单')
  await expect(dialog.locator('[name=title]')).toHaveValue('订单导出')
  await expect(dialog.locator('[name=description]')).toHaveValue(/保留原单编号。\n支持整月下载。/)
  await fill('criteria', '核对两条来源')
  await submit('创建需求')
  await expect(page.locator('.source')).toContainText('2 条关联消息')
  await page.locator('.source').click()
  await expect(dialog.locator('.ti-provenance')).toHaveCount(2)
  await expect(dialog).toContainText(batch)
  await expect(dialog).toContainText('历史工单 · 旧客服 · 00071')
  await expect(dialog.getByRole('link')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.goto(inbox)
  await click('导入工单')
  await choose(page, example)
  await click('预览导入')
  await expect(dialog).toContainText('全部重复')
  await expect(dialog).toContainText('已关联 MIGRATE-')
  await expect(dialog.getByRole('checkbox')).toHaveCount(0)
  await click('调整映射')
  await choose(page, example.replace('订单导出', '标题变更'))
  await click('预览导入')
  await expect(button('冲突 1')).toHaveAttribute('aria-pressed', 'true')
  await expect(dialog).toContainText('标题不同')
  await expect(dialog.getByRole('checkbox')).toHaveCount(0)
  await click('导入记录')
  await expect(dialog.locator('.ti-history')).toHaveCount(1)
  await expect(dialog).toContainText('迁移产品')
  await dialog.locator('.ti-history').click()
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('已关联 MIGRATE-')
  await click('移除批次筛选')
  await expect(page.getByLabel('收件来源')).toBeFocused()
  await expect(page.locator('.ti-batch')).toHaveCount(0)
  expect(
    calls.every((url) => [base + 'commands', base + 'ticket-imports/preview'].includes(url)),
  ).toBeTruthy()
  expect(writes).toHaveLength(2)
})

test('custom columns, private ignored cells and competing commits on a narrow dark screen', async ({
  page,
}, info) => {
  await enter(page, 'ADMIN')
  const { button, click, dialog } = desk(page)
  await click('切换主题')
  await page.setViewportSize({ width: 320, height: 740 })
  await fit(page)
  const bodies: string[] = []
  const outside: string[] = []
  page.on('request', (req) => {
    if (req.method() === 'POST') bodies.push(req.postData() ?? '')
    if (!req.url().startsWith(privateUrl + '/') && !req.url().startsWith('blob:'))
      outside.push(req.url())
  })
  await click('导入工单')
  const csv =
    '归档键,摘要文,备注,原始日期,内部URL\n000A,无损迁移,=1+2,2025-01-02,ignored-secret\n000B,公式文本,"<img src=""https://leak.invalid/test"">",2025-01-05,cookieXYZ'
  await choose(page, csv, 'vo-planning-' + 'A'.repeat(100) + '.csv')
  await dialog.getByLabel('统一来源').fill('旧库')
  async function map(name: string, col: number) {
    await dialog.getByLabel(name, { exact: true }).selectOption(String(col))
  }
  await map('工单编号', 0)
  await map('标题', 0)
  await expect(dialog.getByRole('alert')).toContainText('每列只能使用一次')
  await map('标题', 1)
  await map('正文', 2)
  await map('原创建时间', 3)
  await expect(dialog).toContainText('未映射 1 列')
  await expect(dialog).not.toContainText('ignored-secret')
  await expect(button('预览导入')).toBeEnabled()
  await fit(page)
  await scan(page)
  expect(bodies).toEqual([])
  let proceed!: () => void
  const released = new Promise<void>((resolve) => {
    proceed = resolve
  })
  await page.route(
    base + 'ticket-imports/preview',
    async (route) => {
      await released
      await route.continue()
    },
    { times: 1 },
  )
  await click('预览导入')
  try {
    await expect(dialog.getByRole('status')).toContainText('正在核对')
    await expect(button('关闭')).toBeDisabled()
    await expect(button('预览导入')).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeVisible()
  } finally {
    proceed()
  }
  await expect(button('新增 2')).toBeVisible()
  await dialog.locator('summary').last().click()
  await expect(dialog.locator('img')).toHaveCount(0)
  await expect(dialog).toContainText('<img src="https://leak.invalid/test">')
  await fit(page)
  await scan(page)
  await page.screenshot({ path: info.outputPath('import-dark.png') })
  const sent = JSON.parse(bodies[0]!)
  expect(sent.rows[0]).toEqual({
    line: 2,
    system: '旧库',
    ticket: '000A',
    title: '无损迁移',
    body: '=1+2',
    opened: '2025-01-02',
  })
  const first = await saveAnother(page, [sent.rows[0]])
  await dialog.getByRole('checkbox').check()
  await click('确认导入 2 条')
  await expect(dialog.getByRole('alert')).toContainText('预览已失效')
  await click('调整映射')
  await click('预览导入')
  await expect(button('跳过 1')).toBeVisible()
  await expect(button('新增 1')).toBeVisible()
  await expect(dialog.getByRole('checkbox')).not.toBeChecked()
  await dialog.getByRole('checkbox').check()
  await click('确认导入 1 条')
  await expect(dialog).toContainText('已导入 1 条，跳过 1 条')
  const second = await dialog.locator('.ti-finish code').innerText()
  expect(second).not.toBe(first)
  await click('导入记录')
  await expect(dialog.locator('.ti-history').first()).toContainText(second)
  await fit(page)
  await scan(page)
  await dialog.locator('.ti-history').first().click()
  await expect(page.locator('.intake')).toHaveCount(1)
  await expect(page.locator('.intake')).toContainText('旧库 · 000B')
  await expect(page.locator('.intake img')).toHaveCount(0)
  await expect(page.locator('.ti-batch')).toContainText(second)
  await fit(page)
  await scan(page, 'main')
  await page.screenshot({ path: info.outputPath('import-batch-dark.png') })
  await page.getByLabel('收件来源').selectOption('manual')
  await expect(page.locator('.ti-batch')).toHaveCount(0)
  await click('导入工单')
  await click('导入记录')
  await dialog.locator('.ti-history').filter({ hasText: first }).click()
  await expect(page.locator('.intake')).toHaveCount(1)
  await expect(page.locator('.intake')).toContainText('=1+2')
  await click('录入消息')
  await desk(page).fill('text', '新的手工消息')
  await desk(page).submit('放入收件箱')
  await expect(page.locator('.ti-batch')).toHaveCount(0)
  await expect(page.getByLabel('收件来源')).toHaveValue('')
  await expect(page.getByText('新的手工消息')).toBeVisible()
  expect(bodies.join(' ')).not.toMatch(/ignored-secret|cookieXYZ|vo-planning-|内部URL|归档键/)
  expect(outside).toEqual([])
})

test('viewer continues to read project inbox items without import controls or history access', async ({
  page,
}) => {
  await enter(page, 'VIEWER')
  const { button } = desk(page)
  await expect(button('导入工单')).toHaveCount(0)
  await expect(button('录入消息')).toHaveCount(0)
  await page.getByLabel('收件来源').selectOption('csv')
  await expect(page.locator('.intake input')).toHaveCount(0)
  const headers = { Authorization: 'Bearer ' + testKey('USER_IMPORT_VIEWER') }
  const history = await page.request.get(base + 'ticket-imports', { headers })
  expect(history.status()).toBe(403)
  const preview = await page.request.post(base + 'ticket-imports/preview', {
    headers,
    data: { rows: [] },
  })
  expect(preview.status()).toBe(403)
})
