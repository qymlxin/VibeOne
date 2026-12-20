import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initialize, fromFile } from '../apps/server/instance.ts'
import { planChanges, activateChanges } from '../scripts/connection-changes.ts'
import { desk } from './support.ts'
import { normalizePlan } from '../packages/contracts/connections.ts'

for (const [width, mode] of [
  [1440, 'light'],
  [320, 'dark'],
] as const)
  test(
    'a domain and renewal plan activates without secrets at ' + width + ' px',
    async ({ page }, info) => {
      await page.setViewportSize({ width, height: 810 })
      const { button, click, fill, choose, dialog, submit } = desk(page)
      const fits = async () => {
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        )
        expect(
          await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        ).toBe(true)
      }
      const add = async (title: string) => {
        await page.getByLabel('搜索接入项').fill(title)
        const action = button('添加' + title)
        await action.focus()
        await page.keyboard.press('Enter')
        await expect(dialog).toBeVisible()
      }
      await page.goto('/#/VO/connections')
      await click('为新项目配置')
      await dialog.getByLabel('新装项目编号').fill('edge')
      await submit('开始配置')
      await expect(button('回到当前项目')).toBeFocused()
      await expect(page.getByText('新装项目 · EDGE')).toBeVisible()
      await page.evaluate((theme) => (document.documentElement.dataset.theme = theme), mode)
      const checks = [
        ['tls', 'TLS 证书'],
        ['dns', 'DNS 记录'],
      ] as const
      for (const [kind, name] of checks) {
        await add(name)
        await page.keyboard.press('Escape')
        await expect(button('添加' + name)).toBeFocused()
        await page.keyboard.press('Enter')
        await expect(
          dialog.locator('[name=url],[name=port],[name=ca],[name=servers],input[type=password]'),
        ).toHaveCount(0)
        await fill('name', '订单网关 · ' + name)
        await fill('id', 'orders-' + kind)
        await fill('environment', 'stage')
        await fill('owner', '平台工程')
        await fill('host', '*.example')
        if (kind === 'dns') await fill('expected', '192.0.2.1')
        await click('加入方案')
        await expect(dialog.getByRole('alert')).toHaveText(/已授权域名/)
        await expect(dialog.getByRole('alert')).toBeFocused()
        await fill('host', 'Orders.Example.')
        if (kind === 'tls') {
          await expect(dialog.getByLabel('最低剩余天数')).toHaveValue('30')
          await expect(dialog).toContainText('443')
          await fill('minDays', '0')
          await click('加入方案')
          await expect(dialog.getByRole('alert')).toContainText('1 至 365')
          await fill('minDays', '21')
        } else {
          await expect(dialog.getByLabel('记录类型')).toHaveValue('A')
          await choose('record', 'CNAME')
          await fill('expected', 'edge.example\nsecond.example')
          await click('加入方案')
          await expect(dialog.getByRole('alert')).toContainText('预期记录值')
          await choose('record', 'AAAA')
          await fill('expected', '2001:0DB8::2\n2001:db8::1')
        }
        await expect(dialog.getByLabel('已授权域名')).toHaveValue('Orders.Example.')
        await fits()
        const result = await new AxeBuilder({ page }).include('[role=dialog]').analyze()
        expect(result.violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([])
        await dialog.locator('.form-fields').evaluate((el) => (el.scrollTop = el.scrollHeight))
        await page.screenshot({ path: info.outputPath('domain-' + kind + '-' + width + '.png') })
        await submit('加入方案')
        await add('定时巡检')
        await fill('id', 'orders-' + kind)
        await choose('interval', kind === 'tls' ? '3600' : '300')
        await submit('加入方案')
      }
      await add('手动演练环境')
      await fill('id', 'stage')
      await fill('name', '网关演练')
      await fill('checks', 'orders-tls,orders-dns')
      await submit('加入方案')
      await page.route('**/api/projects/VO/connections/preview', (r) => r.abort(), { times: 1 })
      await click('核对方案 5')
      await click('重新核对')
      await expect(page.getByText('本次变更不需要新增凭据。')).toBeVisible()
      await fits()
      await page.getByLabel('我已核对变更范围与目标').check()
      const download = page.waitForEvent('download')
      await click('下载接入方案')
      const file = await download
      const root = mkdtempSync(join(tmpdir(), 'vo-gateways-domain-'))
      try {
        const content = readFileSync(await file.path(), 'utf8')
        expect(content).not.toMatch(/"password"|"token"|"bearer"|"servers"|"port"|"secret"/)
        const data = normalizePlan(JSON.parse(content))
        expect(data.project).toBe('EDGE')
        expect(data.changes.find((r) => r.kind === 'dns')?.values).toMatchObject({
          host: 'orders.example',
          record: 'AAAA',
          expected: '2001:db8::1\n2001:db8::2',
        })
        const from = join(root, file.suggestedFilename())
        writeFileSync(from, content)
        const directory = join(root, 'instance')
        const paths = initialize({ project: 'EDGE', name: 'Gateway', owner: 'Owner', directory })
        const review = planChanges(directory, { from })
        expect(review.issues).toEqual([])
        expect(review.credentials).toEqual([])
        activateChanges(directory, { from }, review.approval)
        const project = fromFile(paths.config, paths.secrets).projects[0]!
        expect(project.monitors?.map((r) => r.interval)).toEqual([3600, 300])
        expect(project.environments[0]?.checks).toEqual(['orders-tls', 'orders-dns'])
        expect(project.resources[0]).toMatchObject({
          type: 'tls',
          host: 'orders.example',
          minDays: 21,
        })
        expect(project.resources[1]).toMatchObject({
          type: 'dns',
          expected: ['2001:db8::1', '2001:db8::2'],
        })
      } finally {
        rmSync(root, { recursive: true, force: true })
        await file.delete()
      }
      await page.goto('/#/VO/resources')
      const filter = page.getByLabel('资源类型')
      for (const [kind, title] of checks) {
        await filter.selectOption(kind)
        await expect(filter.locator('option:checked')).toHaveText(title)
        await expect(page.getByText('未找到符合条件的资源。')).toBeVisible()
        await fits()
      }
    },
  )

test('an administrator can import the example with two monitors and a separate application check', async ({
  page,
}, info) => {
  const { click, submit, dialog, button } = desk(page)
  await page.goto('/#/VO/connections')
  await click('为新项目配置')
  await dialog.getByLabel('新装项目编号').fill('EDGE')
  await submit('开始配置')
  await expect(button('回到当前项目')).toBeFocused()
  await page
    .getByLabel('选择接入方案')
    .setInputFiles('deploy/examples/domain-health.connections.json')
  await click('核对方案 7')
  const pane = page.locator('.connection-review')
  await expect(pane).toContainText('Gateway certificate')
  await expect(pane).toContainText('Gateway addresses')
  await expect(pane).toContainText('Orders readiness')
  await expect(pane).toContainText('本次变更不需要新增凭据。')
  await page.screenshot({ path: info.outputPath('domain-sample.png') })
  await page.getByLabel('我已核对变更范围与目标').check()
  await expect(button('下载接入方案')).toBeEnabled()
})
