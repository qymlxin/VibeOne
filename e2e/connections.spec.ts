import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { readFileSync } from 'node:fs'
import { desk } from './support.ts'
import { privateUrl } from './urls.ts'
import { testKey } from '../tests/fixtures.ts'
import { normalizePlan } from '../packages/contracts/connections.ts'

async function inspect(page: Page, selector = '.connections') {
  const result = await new AxeBuilder({ page }).include(selector).analyze()
  expect(
    result.violations.map((v) => [
      v.id,
      v.nodes.slice(0, 2).map((n) => [n.target, n.failureSummary]),
    ]),
  ).toEqual([])
}
test('the connection editor previews a bound plan and keeps unsubmitted drafts inside the project', async ({
  page,
}, info) => {
  const { click, button, dialog, fill, submit } = desk(page)
  await page.goto('/#/VO/integrations')
  await click('配置接入')
  await expect(button('核对方案 0')).toBeDisabled()
  await page.screenshot({ path: info.outputPath('catalog.png') })
  await inspect(page)
  await page.getByLabel('搜索接入项').fill('飞书')
  await button('添加飞书').focus()
  await page.keyboard.press('Enter')
  await fill('appId', 'cli_demo')
  await fill('conversations', 'oc_shop\noc_project')
  await inspect(page, '[role=dialog]')
  await submit('加入方案')
  await click('返回集成')
  await click('配置接入')
  await expect(button('核对方案 1')).toBeEnabled()
  await page.getByRole('button', { name: /^开发与评审/ }).click()
  await click('添加编码执行器')
  await dialog.getByLabel('Claude Code').check()
  await fill('dailyStarts', '7')
  await submit('加入方案')
  await click('切换主题')
  await inspect(page)
  await click('核对方案 2')
  await expect(button('下载接入方案')).toBeDisabled()
  await page.locator('details summary').first().click()
  await inspect(page)
  for (const width of [960, 590, 390, 320]) {
    await page.setViewportSize({ width, height: 760 })
    expect(await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(
      true,
    )
  }
  await page.screenshot({ path: info.outputPath('review.png') })
  await page.getByLabel('我已核对变更范围与目标').check()
  const file = page.waitForEvent('download')
  await click('下载接入方案')
  const dl = await file
  expect(dl.suggestedFilename()).toBe('VO.connections.json')
  const buffer = readFileSync(await dl.path())
  const plan = normalizePlan(JSON.parse(buffer.toString('utf8')))
  expect(plan.project).toBe('VO')
  expect(plan.revision).toMatch(/^[a-f0-9]{64}$/)
  expect(plan.changes[1]?.values.engines).toBe('codex,claude')
  expect(plan.changes[1]?.values.dailyStarts).toBe('7')
  await dl.delete()
  await click('撤回飞书')
  await click('撤回编码执行器')
  const upload = page.getByLabel('选择接入方案')
  await upload.setInputFiles({
    name: 'invalid.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...plan, token: 'not-accepted' })),
  })
  await expect(page.locator('.connection-warning')).toBeVisible()
  await upload.setInputFiles({ name: 'restore.json', mimeType: 'application/json', buffer })
  await expect(button('核对方案 2')).toBeEnabled()
  await upload.setInputFiles({ name: 'duplicate.json', mimeType: 'application/json', buffer })
  await expect(page.locator('.connection-warning')).toContainText('已有同一项')
  await page.screenshot({ path: info.outputPath('mobile.png') })
  expect(await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(
    true,
  )
})
test('the direct connection route does not load admin data or controls for a viewer', async ({
  page,
}) => {
  const seen: string[] = []
  page.on('request', (r) => {
    if (
      r.url().includes('/api/projects/ONE/connections') ||
      r.url().includes('/assets/connections-')
    )
      seen.push(r.url())
  })
  await page.goto(privateUrl + '/#/ONE/connections')
  const { click, button } = desk(page)
  await page.locator('.access form').waitFor()
  if (!(await page.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill(testKey('USER_VIEWER'))
  await click('登录')
  await expect(page.getByText('仅管理员可以配置接入。')).toBeVisible()
  await click('返回集成')
  await expect(page.locator('main h1')).toHaveText('集成与插件')
  await expect(button('配置接入')).toHaveCount(0)
  expect(seen).toEqual([])
})
