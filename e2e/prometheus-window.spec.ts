import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { normalizePlan } from '../packages/contracts/connections.ts'
import { deliverySnapshot } from '../packages/contracts/evidence.ts'
import { initialize, fromFile } from '../apps/server/instance.ts'
import { planChanges, activateChanges } from '../scripts/connection-changes.ts'
import { testKey } from '../tests/fixtures.ts'
import { privateProm, windowPolicy } from '../tests/prometheus-fixture.ts'
import { privateUrl } from './urls.ts'
import { desk } from './support.ts'

async function inspect(page: Page, selector: string) {
  const check = await new AxeBuilder({ page }).include(selector).analyze()
  expect(check.violations.map((v) => [v.id, v.nodes[0]?.failureSummary])).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(
    await page
      .locator(selector)
      .evaluateAll((elements) => elements.every((el) => el.scrollWidth <= el.clientWidth + 1)),
  ).toBe(true)
}
async function download(page: Page, label: string) {
  const next = page.waitForEvent('download')
  await desk(page).click(label)
  const file = await next
  try {
    return readFileSync(await file.path(), 'utf8')
  } finally {
    await file.delete()
  }
}
function apply(content: string) {
  const root = mkdtempSync(join(tmpdir(), 'vo-gateways-watch-'))
  try {
    const project = 'WATCH'
    const data = normalizePlan(JSON.parse(content))
    expect(data.project).toBe(project)
    expect(data.changes.map((r) => r.kind)).toEqual(['prometheus', 'monitor', 'manual'])
    expect(content).not.toMatch(
      /"bearer"|"secret"|"token"|"password"|VO_WATCH_|"command"|"query"|private-expression/,
    )
    const from = join(root, 'host.json')
    const directory = join(root, 'instance')
    writeFileSync(from, content, { mode: 0o600 })
    const paths = initialize({ project, name: 'Orders', owner: 'Owner', directory })
    const current = () => fromFile(paths.config, paths.secrets).projects[0]!
    const review = planChanges(directory, { from })
    expect(review.issues).toEqual([])
    expect(review.missing).toHaveLength(1)
    expect(JSON.stringify(review.policies)).not.toMatch(privateProm)
    for (const name of review.missing)
      writeFileSync(join(paths.secrets, name), testKey(name), { mode: 0o600 })
    const result = activateChanges(directory, { from }, review.approval)
    expect(current().resources[0]).toMatchObject({
      type: 'prometheus',
      url: 'https://metrics.example',
      operator: 'gte',
      threshold: 0.99,
      window: windowPolicy,
    })
    expect(current().monitors?.[0]?.id).toBe('orders-watch')
    const rollback = { revision: result.history }
    activateChanges(directory, rollback, planChanges(directory, rollback).approval)
    expect(current().resources).toEqual([])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
for (const [width, theme, id] of [
  [1440, 'light', 'METRICD'],
  [320, 'dark', 'METRICM'],
] as const) {
  test(
    'continuous window selection, correction and protected activation at ' + width + ' px',
    async ({ page }, info) => {
      await page.setViewportSize({ width, height: 840 })
      const { click, button, dialog, fill, submit } = desk(page)
      await page.goto('/#/VO/connections')
      await click('为新项目配置')
      await dialog.getByLabel('新装项目编号').fill('watch')
      await submit('开始配置')
      await expect(button('回到当前项目')).toBeFocused()
      await page.evaluate((mode) => (document.documentElement.dataset.theme = mode), theme)
      const search = page.getByLabel('搜索接入项')
      const add = async (title: string) => {
        await search.fill(title)
        await button('添加' + title).press('Enter')
        await expect(dialog).toBeVisible()
      }
      await search.fill('连续窗口')
      await expect(button('添加Prometheus')).toBeVisible()
      await add('Prometheus')
      await page.keyboard.press('Escape')
      await expect(button('添加Prometheus')).toBeFocused()
      await page.keyboard.press('Enter')
      const mode = dialog.getByRole('checkbox', { name: '连续窗口验收' })
      const metric = dialog.locator('[name=metric]')
      const query = dialog.locator('[name=query]')
      await expect(mode).not.toBeChecked()
      await expect(
        dialog.locator(
          '[name=metric],[name=seriesLabels],[name=command],[name=bearer],input[type=password]',
        ),
      ).toHaveCount(0)
      for (const [key, value] of Object.entries({
        id: 'orders-watch',
        name: '订单可用性',
        owner: '平台组',
        environment: 'stage',
        url: 'https://metrics.example',
        query: 'private-expression',
        threshold: '0.99',
      }))
        await fill(key, value)
      await mode.press('Space')
      await page.keyboard.press('Tab')
      await expect(metric).toBeFocused()
      await expect(query).toHaveCount(0)
      for (const [key, value] of Object.entries({
        windowSeconds: '300',
        maxGapSeconds: '45',
        expectedSeries: '1',
      }))
        await expect(dialog.locator('[name=' + key + ']')).toHaveValue(value)
      const alert = dialog.getByRole('alert')
      await fill('seriesLabels', 'job=orders')
      for (const [key, bad, reason, good] of [
        ['metric', 'rate(up)', '指标名称', windowPolicy.metric],
        ['seriesLabels', 'job=one\njob=two', '精确标签', 'job=private-check\nregion=华东'],
        ['windowSeconds', '14', '观察窗口', '60'],
        ['maxGapSeconds', '21', '最大采样间隔', '20'],
        ['expectedSeries', '33', '预期序列数', '2'],
      ] as const) {
        await fill(key, bad)
        await click('加入方案')
        await expect(alert).toBeFocused()
        await expect(alert).toContainText(reason)
        await fill(key, good)
      }
      await inspect(page, '[role=dialog]')
      await mode.evaluate((el) => el.scrollIntoView({ block: 'start' }))
      await page.screenshot({ path: info.outputPath('window-editor-' + width + '.png') })
      await submit('加入方案')
      await click('编辑')
      await expect(metric).toHaveValue(windowPolicy.metric)
      await mode.uncheck()
      await expect(metric).toHaveCount(0)
      await expect(query).toHaveValue('')
      await mode.check()
      await expect(dialog.locator('[name=expectedSeries]')).toHaveValue('2')
      await submit('更新变更')
      await add('定时巡检')
      await fill('id', 'orders-watch')
      await submit('加入方案')
      await add('手动演练环境')
      await fill('id', 'stage')
      await fill('name', '订单验收')
      await fill('checks', 'orders-watch')
      await submit('加入方案')
      await page.route('**/api/projects/VO/connections/preview', (r) => r.abort(), { times: 1 })
      await click('核对方案 3')
      await click('重新核对')
      const review = page.locator('.connection-review')
      await expect(review.locator('.connection-key')).toHaveCount(1)
      await review.locator('summary').filter({ hasText: '订单可用性' }).click()
      await expect(review).toContainText('job=private-check')
      await expect(review).not.toContainText('private-expression')
      await expect(review.getByText('0.99', { exact: true })).toBeVisible()
      await page.screenshot({ path: info.outputPath('window-review-' + width + '.png') })
      await page.getByLabel('我已核对变更范围与目标').check()
      apply(await download(page, '下载接入方案'))
    },
  )
  test(
    'manual Prometheus checks, waiting gate and frozen evidence at ' + width + ' px',
    async ({ page }, info) => {
      test.setTimeout(50_000)
      await page.setViewportSize({ width, height: 840 })
      const { click, dialog, button, fill, submit } = desk(page)
      const project = privateUrl + '/#/' + id
      const delivery = (index: number) => project + '/work/' + id + '-' + index + '/delivery'
      await page.goto(project + '/resources')
      await page.locator('.access form').waitFor()
      if (!(await page.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
      await page.getByLabel('访问密钥').fill(testKey('USER_' + id + '_OPS'))
      await click('登录')
      await expect(page.locator('.access')).toBeHidden()
      await expect(page.getByRole('main')).toBeVisible()
      await page.evaluate((mode) => (document.documentElement.dataset.theme = mode), theme)
      await page.getByLabel('资源类型').selectOption('prometheus')
      const assets = page.locator('.asset')
      await expect(assets).toHaveCount(4)
      await expect(assets.filter({ hasText: '当前值' })).toContainText('瞬时')
      await expect(assets.filter({ hasText: '上次结果' })).toContainText('已过期')
      await page.getByPlaceholder('搜索资源、负责人或环境').fill('连续 60 秒')
      await expect(assets).toHaveCount(2)
      const row = assets.filter({ hasText: '订单可用性' })
      await expect(row).toContainText('未检查')
      const history = row.getByRole('button', { name: '检查记录' })
      await history.press('Enter')
      await expect(dialog).toContainText('还没有检查记录')
      await page.keyboard.press('Escape')
      await expect(history).toBeFocused()
      const check = row.getByRole('button', { name: '立即检查' })
      await page.route('**/api/projects/' + id + '/probes/orders-watch', (route) => route.abort(), {
        times: 1,
      })
      await check.click()
      await expect(row.getByRole('alert')).toBeVisible()
      for (const [state, text] of [
        ['未知', '采样间隔超过 20 秒'],
        ['异常', '最低值 0 < 0.99'],
        ['健康', '最低值 0.99 ≥ 0.99'],
      ] as const) {
        await check.press('Enter')
        await expect(row.getByRole('button', { name: '正在检查' })).toBeDisabled()
        await expect(row).toContainText(text)
        await expect(row.locator('.badge')).toHaveText(state)
        await expect(row).not.toContainText(privateProm)
        if (state === '异常') {
          await inspect(page, '.asset')
          await page.screenshot({ path: info.outputPath('window-failure-' + width + '.png') })
        }
      }
      await history.press('Enter')
      await expect(dialog.locator('.record')).toHaveCount(3)
      await expect(dialog).toContainText('采样间隔超过')
      await expect(dialog).not.toContainText(privateProm)
      await inspect(page, '[role=dialog]')
      await page.keyboard.press('Escape')
      await expect(history).toBeFocused()
      await page.goto(project + '/connections/prometheus')
      const installed = page.locator('.connection-edit').filter({ hasText: 'orders-watch' })
      await expect(installed).toContainText('连续 60 秒')
      await expect(installed).not.toContainText(privateProm)
      const replace = installed.getByRole('button', { name: '替换' })
      await replace.press('Enter')
      await expect(dialog.getByRole('checkbox', { name: '连续窗口验收' })).toBeChecked()
      await expect(dialog.locator('[name=windowSeconds]')).toHaveValue('60')
      for (const name of ['url', 'metric', 'seriesLabels'])
        await expect(dialog.locator('[name=' + name + ']')).toHaveValue('')
      await page.keyboard.press('Escape')
      await expect(replace).toBeFocused()
      await page.goto(delivery(2))
      await expect(page.getByRole('main')).toContainText(/需完整观察 3600 秒，最早于 .+ UTC 复查/)
      await click('立即检查')
      await expect(assets).toContainText('健康')
      await expect(button('确认交付')).toBeDisabled()
      await expect(button('申请回滚')).toBeEnabled()
      await expect(page.getByRole('main')).not.toContainText(privateProm)
      await assets.scrollIntoViewIfNeeded()
      await page.screenshot({ path: info.outputPath('window-pending-' + width + '.png') })
      await page.goto(delivery(1))
      await expect(assets).toContainText('订单可用性')
      await expect(button('确认交付')).toBeEnabled()
      await click('确认交付')
      await fill('evidence', '监控达标')
      await submit('完成交付')
      await click('查看档案')
      const archive = await download(page, '下载 JSON')
      expect(archive).not.toMatch(privateProm)
      expect(archive).not.toContain('127.0.0.1')
      expect(
        deliverySnapshot.parse(JSON.parse(archive)).observations[0]?.prometheus?.proof,
      ).toMatchObject({ seconds: 60, samples: 8, worst: 0.99, expectedSeries: 2 })
    },
  )
}

test('the WATCH example rejects mixed modes and imports without contacting its targets', async ({
  page,
}) => {
  const { click, dialog, submit, button } = desk(page)
  const path = 'deploy/examples/prometheus-window.connections.json'
  const plan = normalizePlan(JSON.parse(readFileSync(path, 'utf8')))
  const mixed = structuredClone(plan)
  mixed.changes[1]!.values.query = 'private-expression'
  await page.goto('/#/VO/connections')
  await click('为新项目配置')
  await dialog.getByLabel('新装项目编号').fill('WATCH')
  await submit('开始配置')
  const requests: string[] = []
  page.on('request', (r) => {
    if (r.method() !== 'GET' || r.url().includes('.example')) requests.push(r.url())
  })
  const upload = page.getByLabel('选择接入方案')
  await upload.setInputFiles({
    name: 'mixed.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(mixed)),
  })
  await expect(page.getByRole('alert')).toContainText('隐藏字段')
  await expect(page.getByRole('alert')).not.toContainText(privateProm)
  await upload.setInputFiles(path)
  await expect(button('核对方案 5')).toBeEnabled()
  await click('核对方案 5')
  await page.getByLabel('我已核对变更范围与目标').check()
  const text = await download(page, '下载接入方案')
  expect(normalizePlan(JSON.parse(text))).toEqual(plan)
  expect(requests).toHaveLength(1)
  expect(requests[0]).toContain('/connections/preview')
})
