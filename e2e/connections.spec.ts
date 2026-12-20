import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initialize, fromFile } from '../apps/server/instance.ts'
import { planChanges, activateChanges } from '../scripts/connection-changes.ts'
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
  await fill('monthlyStarts', '100')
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
  expect(plan.changes[1]?.values.monthlyStarts).toBe('100')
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

test('a new project plan from the demo installs on another host without copying demo dependencies', async ({
  page,
}) => {
  const { click, fill, submit, dialog } = desk(page)
  await page.goto('/#/VO/connections')
  await click('为新项目配置')
  await dialog.getByLabel('新装项目编号').fill('shop')
  await submit('开始配置')
  await expect(page.getByText('新装项目 · SHOP')).toBeVisible()
  await click('添加GitHub Issues')
  await fill('repository', 'example/orders')
  await submit()
  await click('核对方案 1')
  await page.getByLabel('我已核对变更范围与目标').check()
  const downloaded = page.waitForEvent('download')
  await click('下载接入方案')
  const dl = await downloaded
  const root = mkdtempSync(join(tmpdir(), 'vibeone-connections-e2e-'))
  try {
    const from = join(root, dl.suggestedFilename())
    writeFileSync(from, readFileSync(await dl.path()))
    const dir = join(root, 'instance')
    const paths = initialize({ project: 'SHOP', name: 'Shop', owner: 'Owner', directory: dir })
    const result = planChanges(dir, { from })
    expect(result.issues).toEqual([])
    await expect(page.locator('.connection-review')).toContainText(result.credentials[0]!.name)
    activateChanges(dir, { from }, result.approval)
    const project = fromFile(paths.config, paths.secrets).projects[0]!
    expect(project.github?.repository).toBe('example/orders')
    expect(project.environments).toEqual([])
    expect(project.resources).toEqual([])
    expect(() => planChanges(dir, { from })).toThrow(/状态/)
  } finally {
    rmSync(root, { recursive: true, force: true })
    await dl.delete()
  }
})

test('merge policy adds a service read credential and keeps it outside the downloaded plan', async ({
  page,
}) => {
  const { click, fill, dialog, submit } = desk(page)
  await page.goto('/#/VO/connections')
  await page.getByLabel('搜索接入项').fill('持续集成')
  await click('添加持续集成')
  await fill('source', 'https://ci.example/shop')
  await fill('package', 'orders')
  await fill('required', 'unit,build')
  await dialog.getByLabel('核对仓库合并记录').check()
  await dialog.getByLabel('代码平台').selectOption('gitlab')
  await fill('repositoryUrl', 'https://git.example/group/shop')
  await fill('repositoryId', '12345')
  await fill('branch', 'release/orders')
  await page.setViewportSize({ width: 320, height: 780 })
  await inspect(page, '[role=dialog]')
  await submit('加入方案')
  await click('核对方案 1')
  await expect(page.getByText(/MERGE_READ/).first()).toBeVisible()
  await page.getByLabel('我已核对变更范围与目标').check()
  const pending = page.waitForEvent('download')
  await click('下载接入方案')
  const download = await pending
  const data = readFileSync(await download.path(), 'utf8')
  await download.delete()
  expect(data).not.toContain('MERGE_READ')
  expect(normalizePlan(JSON.parse(data)).changes[0]!.values).toMatchObject({
    requireMerge: 'yes',
    forge: 'gitlab',
    repositoryId: '12345',
    branch: 'release/orders',
  })
})

test('host selector is searchable by every new engine at 320px', async ({ page }) => {
  const { button, dialog } = desk(page)
  await page.setViewportSize({ width: 320, height: 760 })
  await page.goto('/#/VO/connections')
  for (const engine of ['HAProxy', 'Caddy', 'Supervisor']) {
    await page.getByLabel('搜索接入项').fill(engine)
    await expect(button('添加主机与网关')).toBeVisible()
    expect(await page.locator('main').evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(
      true,
    )
  }
  await button('添加主机与网关').focus()
  await page.keyboard.press('Enter')
  await expect(dialog.getByLabel('部署方式').locator('option')).toHaveCount(11)
})

test('a secret-free data service plan includes database, cache, search and tenant-scoped traces', async ({
  page,
}, info) => {
  const { button, click, fill, submit, choose, dialog } = desk(page)
  await page.setViewportSize({ width: 320, height: 740 })
  await page.goto('/#/VO/connections')
  const targets = [
    ['mysql', 'MySQL', '3306'],
    ['redis', 'Redis', '6379'],
    ['search', 'Elasticsearch / OpenSearch', ''],
    ['tempo', 'Grafana Tempo', ''],
  ] as const
  const fits = async () => {
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    ).toBeTruthy()
    expect(
      await page.locator('main').evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
    ).toBeTruthy()
  }
  for (const [code, title, port] of targets) {
    if (code === 'search') {
      await click('导航菜单')
      await click('切换主题')
      await page.keyboard.press('Escape')
      await expect(button('关闭导航')).toHaveCount(0)
    }
    await page.getByLabel('搜索接入项').fill(title)
    await button('添加' + title).focus()
    await page.keyboard.press('Enter')
    await expect(dialog.locator('input[type=password]')).toHaveCount(0)
    await fill('name', title + ' · 业务组')
    await fill('id', 'test-' + code)
    await fill('environment', 'preview')
    await fill('owner', '运维组')
    if (port) {
      await expect(dialog.locator('[name=port]')).toHaveValue(port)
      await expect(dialog).toContainText('TLS')
      await fill('host', code + '.example')
      await fill('user', 'monitor')
    } else {
      await fill('url', 'https://' + code + '.example')
      if (code === 'search') {
        await choose('scheme', 'ApiKey')
        await choose('minimum', 'yellow')
      } else {
        await fill('tenant', 'tenant.01')
        await fill('query', '{ status = error }')
        await fill('maxTraces', '2')
      }
    }
    await fits()
    if (code === 'redis' || code === 'search') {
      await inspect(page, '[role=dialog]')
      await page.screenshot({ path: info.outputPath(code + '-source.png') })
    }
    await submit('加入方案')
  }
  await click('核对方案 4')
  await expect(page.getByText('4 份', { exact: true })).toBeVisible()
  await fits()
  await page.getByLabel('我已核对变更范围与目标').check()
  const file = page.waitForEvent('download')
  await click('下载接入方案')
  const dl = await file
  const raw = readFileSync(await dl.path(), 'utf8')
  const plan = normalizePlan(JSON.parse(raw))
  expect(raw).not.toMatch(/"password"|"token"|"bearer"|"secret"/i)
  expect(plan.changes.map((r) => r.kind)).toEqual(targets.map((r) => r[0]))
  expect(plan.changes[2]?.values).toMatchObject({ scheme: 'ApiKey', minimum: 'yellow' })
  expect(plan.changes[3]?.values).toMatchObject({ tenant: 'tenant.01', maxTraces: '2' })
  await dl.delete()
  await page.goto('/#/VO/resources')
  const filter = page.getByLabel('资源类型')
  for (const [code, title] of targets) {
    await filter.selectOption(code)
    await expect(filter.locator('option:checked')).toHaveText(title)
    await expect(page.getByText('未找到符合条件的资源。')).toBeVisible()
    await fits()
  }
})
