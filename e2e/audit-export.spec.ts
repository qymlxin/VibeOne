import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { readFileSync } from 'node:fs'
import { desk } from './support.ts'
import { privateUrl } from './urls.ts'
import { testKey } from '../tests/fixtures.ts'
import { auditEvent } from '../packages/contracts/audit.ts'

async function open(page: Page, role = 'ADMIN') {
  const { click } = desk(page)
  await page.goto(privateUrl + '/#/TRACE/audit')
  await page.locator('.access form').waitFor()
  if (!(await page.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill(testKey('USER_AUDIT_' + role))
  await click('登录')
  await expect(page.locator('h1')).toHaveText('审计日志')
}
test('audit downloads pin a project interval, clear failed data and produce private JSONL for collection', async ({
  page,
}, info) => {
  const { button, click, submit } = desk(page)
  let broken = false
  await page.route('**/api/projects/TRACE/audit-export?*', (r) =>
    broken ? r.fulfill({ status: 409, json: { message: '审计位置已变化' } }) : r.continue(),
  )
  await open(page)
  await button('导出记录').focus()
  await page.keyboard.press('Enter')
  const panel = page.locator('.audit-panel')
  await click('核对范围')
  await expect(panel).toContainText('500 条')
  await expect(panel).toContainText('check-14')
  await expect(button('下一批')).toHaveCount(0)
  async function inspect() {
    const check = await new AxeBuilder({ page }).include('.audit-panel').analyze()
    expect(check.violations.map((v) => [v.id, v.nodes[0]?.failureSummary])).toEqual([])
  }
  await inspect()
  await page.screenshot({ path: info.outputPath('audit-main.png') })
  const select = panel.getByLabel('导出范围')
  await select.selectOption('forward')
  await expect(button('下载本批 JSONL')).toHaveCount(0)
  const field = panel.getByLabel('上次序号')
  await field.fill('-9')
  await expect(button('核对范围')).toBeDisabled()
  await field.fill('0')
  await field.press('Enter')
  await expect(panel.getByText('check-1', { exact: true })).toBeVisible()
  async function download(count: number) {
    const next = page.waitForEvent('download')
    await click('下载本批 JSONL')
    const file = await next
    const text = readFileSync(await file.path(), 'utf8')
    expect(text).not.toMatch(/private note|内审管理员|USER_AUDIT|secret|url/i)
    expect(text.endsWith('\n')).toBeTruthy()
    const items = text
      .trimEnd()
      .split('\n')
      .map((row) => auditEvent.parse(JSON.parse(row)))
    expect(items.length).toBe(count)
    expect(file.suggestedFilename()).toEqual(
      'TRACE-audit-' + items[0]!.data.sequence + '-' + items.at(-1)!.data.sequence + '.jsonl',
    )
    await file.delete()
    return items
  }
  const first = await download(500)
  await click('切换主题')
  await page.setViewportSize({ width: 320, height: 800 })
  await expect(button('下一批')).toBeVisible()
  await inspect()
  expect(
    await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBeTruthy()
  await page.screenshot({ path: info.outputPath('audit-narrow.png') })
  broken = true
  await click('下一批')
  await expect(panel.getByRole('alert')).toContainText('审计位置已变化')
  await expect(button('下载本批 JSONL')).toHaveCount(0)
  broken = false
  await panel.getByRole('button', { name: '重试' }).click()
  await expect(panel).toContainText('check-501')
  const last = await download(13)
  expect([...first, ...last].every((it, i) => it.subject === 'check-' + (i + 1))).toBeTruthy()
  await click('接入日志采集')
  await expect(page).toHaveURL(/TRACE\/connections\/audit$/)
  await click('添加审计采集')
  await submit('加入方案')
  await click('核对方案 1')
  await expect(page.getByText(/审计采集/).first()).toBeVisible()
})
test('an audit viewer can inspect their project but cannot export or configure a collector', async ({
  page,
}) => {
  let requests = 0
  page.on('request', (req) => {
    if (req.url().includes('/audit-export')) requests++
  })
  await open(page, 'OBSERVER')
  await expect(page.locator('.timeline')).toContainText('private note')
  await expect(desk(page).button('导出记录')).toHaveCount(0)
  expect(requests).toBe(0)
})
