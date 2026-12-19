import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { deliverySnapshot } from '../packages/contracts/evidence.ts'
import { normalizePlan } from '../packages/contracts/connections.ts'
import { initialize, fromFile } from '../apps/server/instance.ts'
import { businessIssue } from '../apps/server/config.ts'
import { planChanges, activateChanges } from '../scripts/connection-changes.ts'
import { testKey } from '../tests/fixtures.ts'
import { legacySettings } from './business-fixture.ts'
import { desk } from './support.ts'
import { privateUrl } from './urls.ts'

async function signIn(page: Page, project: string, actor: string, tab: string, theme: string) {
  await page.goto(privateUrl + '/#/' + project + '/' + tab)
  await page.locator('.access form').waitFor()
  if (!(await page.getByLabel('访问密钥').isVisible())) await desk(page).click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill(testKey('USER_' + actor + '_' + project))
  await desk(page).click('登录')
  await expect(page.locator('.access')).toBeHidden()
  await expect(page.getByRole('main')).toBeVisible()
  await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
}
async function download(page: Page, label: string) {
  const request = page.waitForEvent('download')
  await desk(page).click(label)
  const result = await request
  const data = readFileSync(await result.path(), 'utf8')
  await result.delete()
  return data
}
async function inspect(page: Page) {
  const result = await new AxeBuilder({ page }).include('[role=dialog]').analyze()
  expect(result.violations.map((v) => [v.id, v.nodes[0]?.failureSummary])).toEqual([])
  expect(
    await page
      .locator('.form-fields:visible')
      .last()
      .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
}
function upgrade(project: string, data: string) {
  const root = mkdtempSync(join(tmpdir(), 'vo-gateways-e2e-check-'))
  try {
    const dir = join(root, 'instance')
    const paths = initialize({ directory: dir, project, name: '验收迁移', owner: 'Owner' })
    const config = JSON.parse(readFileSync(paths.config, 'utf8'))
    const legacy = legacySettings(project)
    config.projects = [{ ...legacy, members: config.projects[0].members }]
    writeFileSync(paths.config, JSON.stringify(config))
    for (const env of legacy.environments)
      for (const key of [env.signingKey, env.receiptKey])
        writeFileSync(join(paths.secrets, key), testKey(key), { mode: 0o600 })
    const from = join(root, 'plan.json')
    writeFileSync(from, data, { mode: 0o600 })
    const plan = planChanges(dir, { from })
    expect(plan.issues).toEqual([])
    activateChanges(dir, { from }, plan.approval)
    const app = fromFile(paths.config, paths.secrets).projects[0]!
    expect(
      businessIssue(
        app,
        app.environments.find((t) => t.id === 'draft')!,
      ),
    ).toBeUndefined()
    expect(
      businessIssue(
        app,
        app.environments.find((t) => t.id === 'live')!,
      ),
    ).toContain('独立业务检查')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

for (const [width, theme, project] of [
  [1440, 'light', 'VERIFYD'],
  [320, 'dark', 'VERIFYM'],
] as const) {
  test(
    'legacy production upgrades and evidence use independent actors at ' + width + ' px',
    async ({ page, browser }, info) => {
      test.setTimeout(60000)
      const viewport = { width, height: 840 }
      await page.setViewportSize(viewport)
      const { button, click, dialog, submit, fill, choose } = desk(page)
      const delivery = (n: number) => 'work/' + project + '-' + n + '/delivery'
      const go = async (tab: string) => {
        await page.goto(privateUrl + '/#/' + project + '/' + tab)
        await expect(page.getByRole('main')).toBeVisible()
      }
      await signIn(page, project, 'OPERATOR', 'readiness', theme)
      await expect(page.locator('.readiness')).toContainText('3 个生产环境缺少独立业务检查')
      await click('生产目标 · 配置接入')
      await expect(page).toHaveURL(new RegExp('#/' + project + '/connections/http$'))
      const source = page.locator('.connection-edit').filter({ hasText: 'draft-ready' })
      await expect(source).toContainText('仅检查 HTTP 连通性')
      const replace = source.getByRole('button', { name: '替换' })
      await replace.focus()
      await page.keyboard.press('Enter')
      await expect(dialog.locator('[name=id]')).toHaveValue('draft-ready')
      await page.keyboard.press('Escape')
      await expect(replace).toBeFocused()
      await page.keyboard.press('Enter')
      for (const [name, text] of Object.entries({
        name: '订单验收',
        environment: 'draft',
        owner: '运维组',
        url: 'https://orders.example/ready',
      }))
        await fill(name, text)
      await choose('assertion', 'json')
      await fill('pointer', 'status')
      await fill('jsonValue', 'UP')
      for (let i = 0; i < 2; i++) {
        await click('加入方案')
        await expect(dialog.getByRole('alert')).toBeFocused()
        await expect(dialog.getByRole('alert')).toContainText('字段路径')
      }
      await fill('pointer', '/status')
      await inspect(page)
      await page.screenshot({ path: info.outputPath('business-edit-' + width + '.png') })
      await submit('加入方案')
      await click('核对方案 1')
      await page.getByLabel('我已核对变更范围与目标').check()
      const data = await download(page, '下载接入方案')
      expect(normalizePlan(JSON.parse(data)).changes[0]).toMatchObject({
        action: 'replace',
        key: 'resource/draft-ready',
        values: { assertion: 'json', pointer: '/status', jsonValue: 'UP' },
      })
      upgrade(project, data)
      await go(delivery(3))
      await click('创建发布计划')
      await choose('environment', 'draft')
      await expect(button('提交审批')).toBeDisabled()
      await expect(dialog).toContainText('独立业务检查')
      await page.keyboard.press('Escape')
      await go(delivery(2))
      await expect(button('下发部署')).toBeDisabled()
      await expect(button('退回开发')).toBeEnabled()
      await expect(page.getByRole('main')).toContainText('调整检查项后重新申请')
      await go(delivery(1))
      await expect(button('申请回滚')).toBeEnabled()
      await expect(button('确认交付')).toBeDisabled()
      await expect(page.getByRole('main')).toContainText('下发人之外')
      await expect(button('审批补充检查')).toHaveCount(0)
      await click('立即检查')
      await expect(page.locator('.asset')).toContainText('HTTP 200')
      const reviewer = await browser.newContext({ viewport })
      try {
        const second = await reviewer.newPage()
        await signIn(second, project, 'REVIEWER', delivery(1), theme)
        const review = desk(second)
        const begin = review.button('审批补充检查')
        await begin.focus()
        await second.keyboard.press('Enter')
        await expect(review.dialog).toContainText('仅可批准一次')
        await second.keyboard.press('Escape')
        await expect(begin).toBeFocused()
        await second.keyboard.press('Enter')
        const target = review.dialog.getByLabel('补充检查', { exact: true })
        await expect(target.locator('option')).toHaveCount(3)
        await expect(review.dialog).not.toContainText('测试环境检查')
        await target.selectOption({ index: 1 })
        const checkbox = review.dialog.getByRole('checkbox')
        await checkbox.focus()
        await second.keyboard.press('Space')
        await expect(review.button('确认批准')).toBeEnabled()
        await target.selectOption({ index: 2 })
        await expect(checkbox).not.toBeChecked()
        await expect(review.button('确认批准')).toBeDisabled()
        await review.fill('reason', '核对业务规则与主机资源指纹')
        await checkbox.check()
        await expect(review.dialog).toContainText('JSON 字段匹配')
        await expect(review.dialog.locator('code').last()).toHaveText(/^[a-f0-9]{64}$/)
        await inspect(second)
        await second.screenshot({ path: info.outputPath('business-review-' + width + '.png') })
        await review.submit('确认批准')
        await expect(second.getByRole('main')).toContainText('林评审 已批准')
        await expect(begin).toHaveCount(0)
      } finally {
        await reviewer.close()
      }
      await page.reload()
      await expect(page.locator('.asset')).toHaveCount(2)
      await expect(button('确认交付')).toBeDisabled()
      await page
        .locator('.asset')
        .filter({ hasText: '订单验收' })
        .getByRole('button', { name: '立即检查' })
        .click()
      await expect(page.locator('.asset').last()).toContainText('JSON 字段匹配')
      await expect(button('确认交付')).toBeDisabled()
      await page
        .locator('.asset')
        .filter({ hasText: '连接检查 live' })
        .getByRole('button', { name: '立即检查' })
        .click()
      await expect(button('确认交付')).toBeEnabled()
      await click('确认交付')
      await fill('evidence', '业务检查均通过')
      await submit('完成交付')
      await click('查看档案')
      const archived = await download(page, '下载 JSON')
      const snapshot = deliverySnapshot.parse(JSON.parse(archived))
      expect(snapshot.releases[0]?.supplement?.resource).toBe('orders-verify')
      expect(snapshot.releases[0]?.supplement?.approvedBy).toBe('reviewer_' + project)
      expect(snapshot.observations[1]?.business?.proof).toEqual({ kind: 'json', status: 200 })
      expect(archived).not.toMatch(/127\.0\.0\.1|\/status|核对业务规则与主机资源指纹/)
    },
  )
}

test('the production example imports and round-trips without credential bytes or a live send', async ({
  page,
}) => {
  const { click, dialog, submit, button } = desk(page)
  const source = 'deploy/examples/business-checks.connections.json'
  await page.goto('/#/VO/connections')
  await click('为新项目配置')
  const requests: string[] = []
  page.on('request', (r) => {
    if (r.method() !== 'GET') requests.push(r.url())
  })
  await dialog.getByLabel('新装项目编号').fill('CHECK')
  await submit('开始配置')
  await page.getByLabel('选择接入方案').setInputFiles(source)
  await expect(button('核对方案 3')).toBeEnabled()
  await click('核对方案 3')
  await page.getByLabel('我已核对变更范围与目标').check()
  const data = await download(page, '下载接入方案')
  expect(normalizePlan(JSON.parse(data))).toEqual(
    normalizePlan(JSON.parse(readFileSync(source, 'utf8'))),
  )
  expect(requests).toHaveLength(1)
  expect(requests[0]).toContain('/connections/preview')
  expect(data).not.toMatch(/test-only|VO_CHECK_/)
})
