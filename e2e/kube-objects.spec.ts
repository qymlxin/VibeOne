import { test, expect } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { initialize, fromFile } from '../apps/server/instance.ts'
import { planChanges, activateChanges } from '../scripts/connection-changes.ts'
import { normalizePlan } from '../packages/contracts/connections.ts'
import { desk } from './support.ts'

const entries = [
  ['state', 'StatefulSet', 'orders-db', 'cf379db1-f332-4ba8-b3f6-ad581a25630f'],
  ['agents', 'DaemonSet', 'collector', 'ca8596c9-a545-49e3-95c1-4741d98d4e49'],
  ['verify', 'Job', 'orders-verify', 'a2f26148-cce0-4d24-8c69-959a6736b6ef'],
  ['data', 'PersistentVolumeClaim', 'orders-volume', '880d6c63-79fb-4ea0-ad66-27c39df1587d'],
] as const
for (const [width, theme] of [
  [1440, 'light'],
  [320, 'dark'],
] as const)
  test(
    'four named Kubernetes objects activate from a credential-free plan at ' + width + ' px',
    async ({ page }, info) => {
      await page.setViewportSize({ width, height: 810 })
      const { click, button, dialog, submit, fill, choose } = desk(page)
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
        await button('添加' + title).press('Enter')
        await expect(dialog).toBeVisible()
      }
      await page.goto('/#/VO/connections')
      await click('为新项目配置')
      await dialog.getByLabel('新装项目编号').fill('fleet')
      await submit('开始配置')
      await expect(button('回到当前项目')).toBeFocused()
      await page.evaluate((mode) => (document.documentElement.dataset.theme = mode), theme)
      for (const kind of ['PVC', 'StatefulSet', 'DaemonSet', 'Job']) {
        await page.getByLabel('搜索接入项').fill(kind)
        await expect(button('添加Kubernetes 对象')).toBeVisible()
      }
      const age = dialog.locator('[name=maxAgeMinutes]')
      for (const [id, kind, name, uid] of entries) {
        await add('Kubernetes 对象')
        await expect(dialog).toContainText('get 权限')
        await expect(
          dialog.locator(
            '[name=token],[name=command],[name=bearer],[name=ca],input[type=password]',
          ),
        ).toHaveCount(0)
        await expect(dialog.getByLabel('对象类型')).toHaveValue('StatefulSet')
        if (id === 'state') {
          await page.keyboard.press('Escape')
          await expect(button('添加Kubernetes 对象')).toBeFocused()
          await page.keyboard.press('Enter')
        }
        await fill('id', 'orders-' + id)
        await fill('name', '订单 · ' + id)
        await fill('owner', '平台组')
        await fill('environment', 'stage')
        await fill('url', 'https://cluster.example:6443')
        await fill('namespace', 'shop')
        await fill('objectName', name)
        await fill('uid', uid)
        await choose('objectKind', kind)
        if (kind === 'Job') {
          await expect(age).toHaveValue('60')
          const alert = dialog.getByRole('alert')
          for (const [field, bad, text, good] of [
            ['url', 'https://cluster.example/apis', 'HTTPS 源站', 'https://cluster.example:6443'],
            ['uid', 'bad', '对象 UID', uid],
            ['namespace', 'Kube_1', '小写字母', 'shop'],
            ['maxAgeMinutes', '0', '10080', '45'],
          ] as const) {
            await fill(field, bad)
            await click('加入方案')
            await expect(alert).toBeFocused()
            await expect(alert).toContainText(text)
            await fill(field, good)
          }
          const report = await new AxeBuilder({ page }).include('[role=dialog]').analyze()
          expect(report.violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([])
          await dialog.locator('.form-fields').evaluate((el) => (el.scrollTop = el.scrollHeight))
          await page.screenshot({ path: info.outputPath('kube-editor-' + width + '.png') })
        } else await expect(age).toHaveCount(0)
        await fits()
        await submit('加入方案')
        if (id === 'state') {
          await click('编辑')
          await choose('objectKind', 'Job')
          await fill('maxAgeMinutes', '123')
          await choose('objectKind', 'StatefulSet')
          await expect(age).toHaveCount(0)
          await submit('更新变更')
          await expect(button('编辑')).toBeFocused()
        }
      }
      await add('定时巡检')
      await fill('id', 'orders-state')
      await submit('加入方案')
      await add('手动演练环境')
      await fill('id', 'stage')
      await fill('name', '集群验收')
      await fill('checks', entries.map(([id]) => 'orders-' + id).join(','))
      await submit('加入方案')
      await page.route('**/api/projects/VO/connections/preview', (route) => route.abort(), {
        times: 1,
      })
      await click('核对方案 6')
      await click('重新核对')
      const pane = page.locator('.connection-review')
      await expect(pane.locator('.connection-key')).toHaveCount(4)
      await expect(pane.getByText('单独提供', { exact: true })).toHaveCount(4)
      await pane.locator('summary').filter({ hasText: '订单 · verify' }).click()
      await expect(pane.getByText('45', { exact: true })).toBeVisible()
      await fits()
      await page.screenshot({ path: info.outputPath('kube-review-' + width + '.png') })
      await page.getByLabel('我已核对变更范围与目标').check()
      const downloading = page.waitForEvent('download')
      await click('下载接入方案')
      const file = await downloading
      const root = mkdtempSync(join(tmpdir(), 'vo-gateways-ui-kube-'))
      try {
        const content = readFileSync(await file.path(), 'utf8')
        expect(content).not.toMatch(
          /"password"|"token"|"bearer"|"secret"|"command"|"path"|VO_FLEET_/,
        )
        const plan = normalizePlan(JSON.parse(content))
        expect(plan.project).toBe('FLEET')
        const bindings = plan.changes.filter((r) => r.kind === 'kubeobject')
        expect(bindings.map((x) => x.values.objectKind)).toEqual(entries.map((x) => x[1]))
        expect(bindings.map((x) => x.values.maxAgeMinutes)).toEqual([
          undefined,
          undefined,
          '45',
          undefined,
        ])
        const from = join(root, file.suggestedFilename())
        writeFileSync(from, content)
        const directory = join(root, 'instance')
        const paths = initialize({ project: 'FLEET', name: 'Fleet', owner: 'Owner', directory })
        const review = planChanges(directory, { from })
        expect(review.issues).toEqual([])
        expect(review.missing.length).toBe(4)
        for (const name of review.missing)
          writeFileSync(join(paths.secrets, name), 'local-validation-token'.repeat(3) + name, {
            mode: 0o600,
          })
        activateChanges(directory, { from }, review.approval)
        const project = fromFile(paths.config, paths.secrets).projects[0]!
        expect(project.monitors?.[0]?.id).toBe('orders-state')
        expect(project.environments[0]?.checks.length).toBe(4)
        for (const [id, kind, name, uid] of entries) {
          expect(project.resources.find((r) => r.id === 'orders-' + id)).toMatchObject({
            type: 'kubeobject',
            url: 'https://cluster.example:6443',
            target: { kind, namespace: 'shop', name, uid },
          })
        }
      } finally {
        rmSync(root, { recursive: true, force: true })
        await file.delete()
      }
      await page.goto('/#/VO/resources')
      await page.getByLabel('资源类型').selectOption('kubeobject')
      await expect(page.getByText('未找到符合条件的资源。')).toBeVisible()
      await fits()
    },
  )

test('the FLEET example imports a separate HTTP check and three scheduled policies', async ({
  page,
}) => {
  const { click, button, dialog, submit } = desk(page)
  await page.goto('/#/VO/connections')
  await click('为新项目配置')
  await dialog.getByLabel('新装项目编号').fill('fleet')
  await submit('开始配置')
  await expect(button('回到当前项目')).toBeFocused()
  await page
    .getByLabel('选择接入方案')
    .setInputFiles('deploy/examples/kubernetes-objects.connections.json')
  await click('核对方案 10')
  const pane = page.locator('.connection-review')
  await expect(pane).toContainText('Orders readiness')
  await expect(pane.locator('summary').filter({ hasText: '定时巡检' })).toHaveCount(3)
  await expect(pane.locator('.connection-key')).toHaveCount(4)
  await expect(pane.getByText('下载接入方案')).toBeDisabled()
})

test('inventory shows a stale manual Job, its scheduled failure, retry and dependency context', async ({
  page,
}, info) => {
  const { button, click, dialog } = desk(page)
  const now = Date.now()
  const at = new Date(now - 30000).toISOString()
  const actor = { id: 'operator', name: '平台组' }
  const sample = {
    id: 'result',
    resource: 'orders-verify',
    checkedBy: actor,
    latencyMs: 20,
    startedAt: at,
  }
  const stale = {
    ...sample,
    summary: 'Job · 成功 1 次 · 2026-12-18 22:45:00 UTC 完成 · 有效期 45 分钟',
    status: 'healthy',
  }
  const unknown = { ...sample, status: 'unknown', summary: 'Job · 控制器尚未同步当前代次' }
  let latest = stale,
    manual = 'stale',
    attempts = 0
  await page.route('**/api/projects/VO/workspace', async (route) => {
    const response = await route.fetch()
    const data = await response.json()
    const bound = entries.map(([id, kind]) => ({
      id: 'orders-' + id,
      type: 'kubeobject',
      objectKind: kind,
      environment: 'stage',
      owner: '平台组',
      name: id === 'verify' ? '迁移验收' : '订单 · ' + id,
      ...(id === 'verify'
        ? {
            latest,
            manual,
            dependsOn: ['orders-data'],
            monitor: {
              id: 'orders-verify',
              interval: 60,
              failures: 3,
              recoveries: 2,
              severity: 'warning',
              fingerprint: 'a'.repeat(64),
              control: 1,
              streak: 1,
              late: false,
              summary: 'Job · 完成已超过 45 分钟',
              samples: [{ status: 'unhealthy', at, latencyMs: 20 }],
              due: new Date(now + 30000).toISOString(),
            },
          }
        : {}),
    }))
    await route.fulfill({ response, json: { ...data, resources: bound } })
  })
  await page.route('**/api/projects/VO/probes/orders-verify', async (route) => {
    attempts++
    if (attempts === 1) return route.abort()
    latest = unknown
    manual = 'unknown'
    await route.fulfill({ status: 200, json: unknown })
  })
  await page.goto('/#/VO/resources')
  const query = page.getByPlaceholder('搜索资源、负责人或环境')
  await page.getByLabel('资源类型').selectOption('kubeobject')
  await expect(page.locator('.record.asset')).toHaveCount(4)
  for (const [width, theme] of [
    [1440, 'light'],
    [320, 'dark'],
  ] as const) {
    await page.setViewportSize({ width, height: 810 })
    await page.evaluate((mode) => (document.documentElement.dataset.theme = mode), theme)
    for (const kind of ['StatefulSet', 'DaemonSet', 'PVC', 'PersistentVolumeClaim', 'Job']) {
      await query.fill(kind)
      await expect(page.locator('.record.asset')).toHaveCount(1)
      await expect(page.locator('.record.asset')).toContainText(
        'Kubernetes · ' + (kind === 'PersistentVolumeClaim' ? 'PVC' : kind),
      )
    }
    await expect(page.locator('.asset .badge')).toHaveText('已过期')
    await expect(page.locator('.asset')).toContainText('上次检查已过期，请重新检查。')
    await expect(page.locator('.asset .good')).toHaveCount(0)
    await button('立即检查').focus()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: info.outputPath('kube-stale-' + width + '.png') })
    await button('迁移验收 · 巡检详情').press('Enter')
    await expect(dialog).toContainText('Job · 完成已超过 45 分钟')
    await page.keyboard.press('Escape')
    await expect(button('迁移验收 · 巡检详情')).toBeFocused()
  }
  await click('立即检查')
  await expect(page.locator('.asset [role=alert]')).toBeVisible()
  await click('立即检查')
  await expect(page.locator('.asset .badge')).toHaveText('未知')
  await expect(page.locator('.asset')).toContainText('控制器尚未同步')
  await click('查看依赖 迁移验收')
  await expect(page.locator('.resource-map')).toContainText('Kubernetes · Job')
  await expect(page.locator('.resource-map')).toContainText('Kubernetes · PVC')
  expect(attempts).toBe(2)
})
