import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { normalizePlan } from '../packages/contracts/connections.ts'
import { initialize, fromFile } from '../apps/server/instance.ts'
import { planChanges, activateChanges } from '../scripts/connection-changes.ts'
import { testKey } from '../tests/fixtures.ts'
import { privateNodeData } from '../tests/node-capacity-fixture.ts'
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

function apply(content: string) {
  const root = mkdtempSync(join(tmpdir(), 'vo-gateways-node-plan-'))
  try {
    const project = 'VOLUME'
    const data = normalizePlan(JSON.parse(content))
    expect(data.project).toBe(project)
    expect(data.changes.map((r) => r.kind)).toEqual(['node', 'monitor', 'manual'])
    expect(content).not.toMatch(/"bearer"|"secret"|"token"|"password"|VO_VOLUME_|"command"/)
    const from = join(root, 'host.json')
    const directory = join(root, 'instance')
    writeFileSync(from, content, { mode: 0o600 })
    const paths = initialize({ project, name: 'Orders', owner: 'Owner', directory })
    const current = () => fromFile(paths.config, paths.secrets).projects[0]!
    const review = planChanges(directory, { from })
    expect(review.issues).toEqual([])
    expect(review.missing).toHaveLength(1)
    for (const name of review.missing)
      writeFileSync(join(paths.secrets, name), testKey(name), { mode: 0o600 })
    const result = activateChanges(directory, { from }, review.approval)
    expect(current().resources[0]).toMatchObject({
      type: 'node',
      url: 'https://node.example/metrics',
      capacity: {
        mountpoint: '/data',
        minMemoryPercent: 7,
        minSpacePercent: 15,
        minInodesPercent: 8,
      },
    })
    expect(current().monitors?.[0]?.id).toBe('orders-volume')
    const rollback = { revision: result.history }
    activateChanges(directory, rollback, planChanges(directory, rollback).approval)
    expect(current().resources).toEqual([])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

for (const [width, theme, id] of [
  [1440, 'light', 'VOLD'],
  [320, 'dark', 'VOLM'],
] as const) {
  test(
    'node enrollment exports a reviewed, activatable host policy at ' + width + ' px',
    async ({ page }, info) => {
      await page.setViewportSize({ width, height: 830 })
      const { click, button, dialog, fill, submit } = desk(page)
      await page.goto('/#/VO/connections')
      await click('为新项目配置')
      await dialog.getByLabel('新装项目编号').fill('volume')
      await submit('开始配置')
      await expect(button('回到当前项目')).toBeFocused()
      await page.evaluate((mode) => (document.documentElement.dataset.theme = mode), theme)
      const search = page.getByLabel('搜索接入项')
      const add = async (title: string) => {
        await search.fill(title)
        await button('添加' + title).press('Enter')
        await expect(dialog).toBeVisible()
      }
      for (const word of ['磁盘', 'inode', 'Linux']) {
        await search.fill(word)
        await expect(button('添加Node Exporter')).toBeVisible()
      }
      await add('Node Exporter')
      await page.keyboard.press('Escape')
      await expect(button('添加Node Exporter')).toBeFocused()
      await page.keyboard.press('Enter')
      const mount = dialog.getByRole('checkbox', { name: '同时检查一个可写挂载点' })
      const path = dialog.locator('[name=mountpoint]')
      await expect(mount).not.toBeChecked()
      await expect(
        dialog.locator('[name=mountpoint],[name=command],[name=bearer],input[type=password]'),
      ).toHaveCount(0)
      for (const [name, value] of Object.entries({
        id: 'orders-volume',
        name: '订单主机 · 数据盘',
        owner: '平台组',
        environment: 'stage',
        url: 'https://node.example/metrics',
      }))
        await fill(name, value)
      await mount.press('Space')
      await page.keyboard.press('Tab')
      await expect(path).toBeFocused()
      await expect(path).toHaveValue('')
      for (const [name, value] of Object.entries({
        minMemoryPercent: '5',
        minSpacePercent: '10',
        minInodesPercent: '10',
      }))
        await expect(dialog.locator('[name=' + name + ']')).toHaveValue(value)
      const alert = dialog.getByRole('alert')
      for (const [name, bad, reason, good] of [
        ['mountpoint', '/data/*', '挂载点', '/data'],
        ['minMemoryPercent', '0', '最低可用内存', '7'],
        ['minSpacePercent', '1.5', '最低可用磁盘空间', '15'],
        ['minInodesPercent', '101', '最低空闲 inode', '8'],
      ]) {
        await fill(name!, bad!)
        await click('加入方案')
        await expect(alert).toBeFocused()
        await expect(alert).toContainText(reason!)
        await fill(name!, good!)
      }
      await inspect(page, '[role=dialog]')
      await dialog.locator('.form-fields').evaluate((el) => (el.scrollTop = el.scrollHeight))
      await page.screenshot({ path: info.outputPath('node-editor-' + width + '.png') })
      await submit('加入方案')
      await click('编辑')
      await expect(path).toHaveValue('/data')
      await mount.uncheck()
      await expect(path).toHaveCount(0)
      await mount.check()
      await expect(dialog.locator('[name=minInodesPercent]')).toHaveValue('8')
      await submit('更新变更')
      await add('定时巡检')
      await fill('id', 'orders-volume')
      await submit('加入方案')
      await add('手动演练环境')
      await fill('id', 'stage')
      await fill('name', '订单验收')
      await fill('checks', 'orders-volume')
      await submit('加入方案')
      await page.route('**/api/projects/VO/connections/preview', (route) => route.abort(), {
        times: 1,
      })
      await click('核对方案 3')
      await click('重新核对')
      const review = page.locator('.connection-review')
      await expect(review.locator('.connection-key')).toHaveCount(1)
      await review.locator('summary').filter({ hasText: '订单主机' }).click()
      await expect(review.getByText('/data', { exact: true })).toBeVisible()
      await expect(review.getByText('15', { exact: true })).toBeVisible()
      await page.screenshot({ path: info.outputPath('node-review-' + width + '.png') })
      await page.getByLabel('我已核对变更范围与目标').check()
      const output = page.waitForEvent('download')
      await click('下载接入方案')
      const file = await output
      try {
        apply(readFileSync(await file.path(), 'utf8'))
      } finally {
        await file.delete()
      }
    },
  )

  test(
    'manual node readings distinguish failures, low space, read-only and recovery at ' +
      width +
      ' px',
    async ({ page }, info) => {
      await page.setViewportSize({ width, height: 830 })
      const { click, dialog } = desk(page)
      const project = privateUrl + '/#/' + id
      await page.goto(project + '/resources')
      await page.locator('.access form').waitFor()
      if (!(await page.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
      await page.getByLabel('访问密钥').fill(testKey('USER_' + id + '_OPS'))
      await click('登录')
      await expect(page.locator('.access')).toBeHidden()
      await expect(page.getByRole('main')).toBeVisible()
      await page.evaluate((mode) => (document.documentElement.dataset.theme = mode), theme)
      await page.getByLabel('资源类型').selectOption('node')
      const assets = page.locator('.asset')
      await expect(assets).toHaveCount(3)
      await expect(assets.filter({ hasText: '内存巡检' })).toContainText('仅内存')
      await expect(assets.filter({ hasText: '归档盘' })).toContainText('已过期')
      const row = assets.filter({ hasText: '订单主机' })
      await expect(row).toContainText('内存和挂载点')
      await expect(row).toContainText('未检查')
      await page.getByPlaceholder('搜索资源、负责人或环境').fill('内存和挂载点')
      await expect(assets).toHaveCount(2)
      const history = row.getByRole('button', { name: '检查记录' })
      await history.press('Enter')
      await expect(dialog).toContainText('还没有检查记录')
      await page.keyboard.press('Escape')
      await expect(history).toBeFocused()
      const check = row.getByRole('button', { name: '立即检查' })
      await page.route(
        '**/api/projects/' + id + '/probes/orders-volume',
        (route) => route.abort(),
        { times: 1 },
      )
      await check.click()
      await expect(row.getByRole('alert')).toBeVisible()
      for (const [state, text] of [
        ['未知', '采集失败'],
        ['异常', '可用磁盘 9.99% < 10%'],
        ['异常', '挂载点只读'],
        ['健康', '空闲 inode 8.00% ≥ 8%'],
      ] as const) {
        await check.press('Enter')
        await expect(row.getByRole('button', { name: '正在检查' })).toBeDisabled()
        await expect(row).toContainText(text)
        await expect(row.locator('.badge')).toHaveText(state)
        await expect(row).not.toContainText(privateNodeData)
        if (text.includes('9.99%')) {
          await inspect(page, '.asset')
          await page.screenshot({ path: info.outputPath('node-low-' + width + '.png') })
        }
      }
      await history.press('Enter')
      await expect(dialog.locator('.record')).toHaveCount(4)
      await expect(dialog).toContainText('挂载点只读')
      await expect(dialog).not.toContainText(privateNodeData)
      await inspect(page, '[role=dialog]')
      await page.screenshot({ path: info.outputPath('node-history-' + width + '.png') })
      await page.keyboard.press('Escape')
      await expect(history).toBeFocused()
      await page.goto(project + '/connections/node')
      const installed = page.locator('.connection-edit').filter({ hasText: 'orders-volume' })
      await expect(installed).toContainText('内存和挂载点')
      await expect(installed).not.toContainText(privateNodeData)
      const replace = installed.getByRole('button', { name: '替换' })
      await replace.press('Enter')
      await expect(dialog.getByRole('checkbox', { name: '同时检查一个可写挂载点' })).toBeChecked()
      await expect(dialog.locator('[name=mountpoint]')).toHaveValue('')
      await expect(dialog.locator('[name=url]')).toHaveValue('')
      await page.keyboard.press('Escape')
      await expect(replace).toBeFocused()
    },
  )
}
