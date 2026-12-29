import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { readFileSync } from 'node:fs'
import { desk } from './support.ts'
import { engineLabels } from '../packages/contracts/catalog.ts'
import { hostConfig } from '../packages/contracts/host.ts'
import { runtimeKinds } from '../packages/contracts/runtime.ts'
import { resolveHost } from '../apps/deployer/runtime/profile.ts'
import { normalizePlan } from '../packages/contracts/connections.ts'
const json = (file: string) => JSON.parse(readFileSync('deploy/examples/' + file + '.json', 'utf8'))
async function file(page: Page, button: string, name: string) {
  const request = page.waitForEvent('download')
  await desk(page).click(button)
  const download = await request
  expect(download.suggestedFilename()).toBe(name)
  const value = JSON.parse(readFileSync(await download.path(), 'utf8'))
  await download.delete()
  return value
}
async function accessible(page: Page) {
  const issues = (await new AxeBuilder({ page }).include('[role=dialog]').analyze()).violations
  expect(
    issues.map((v) => [v.id, v.nodes.slice(0, 2).map((n) => [n.target, n.failureSummary])]),
  ).toEqual([])
}
for (const driver of [...runtimeKinds, 'kubernetes'] as const) {
  test(
    'receiver wizard prepares the ' + driver + ' target without transmitting its private file',
    async ({ page }, info) => {
      const { click, dialog, fill, button, submit } = desk(page)
      const expected = json(driver === 'kubernetes' ? 'deployer/config' : 'runtime/' + driver)
      const tag = driver === 'kubernetes' ? 'Kubernetes' : engineLabels[driver]
      await page.goto('/#/VO/connections')
      await click('为新项目配置')
      const sent: string[] = []
      page.on('request', (r) => {
        if (r.method() !== 'GET') sent.push(r.url() + ' ' + r.postData())
      })
      await dialog.getByLabel('新装项目编号').fill('shop')
      await submit('开始配置')
      if (driver === 'nginx') await click('切换主题')
      await page.getByRole('button', { name: /^发布与网关/ }).click()
      await click('接入向导')
      if (
        driver === 'nginx' ||
        driver === 'docker' ||
        driver === 'caddy' ||
        driver === 'supervisor'
      )
        await accessible(page)
      await dialog.getByText(tag, { exact: true }).click()
      if (driver === 'nginx' || driver === 'kubernetes')
        await page.setViewportSize({ width: 320, height: 700 })
      if (driver === 'traefik' || driver === 'supervisor' || driver === 'haproxy')
        await page.setViewportSize({ width: 390, height: 760 })
      await click('下一步')
      for (const [field, value] of Object.entries({
        environment: expected.environment,
        title: '灰度场景',
        owner: '运维组',
        package: 'orders',
        workspace: expected.workspace,
        endpoint: 'https://ops.example',
        health: 'https://orders.example/ready',
        source: 'https://ci.example/shop/orders',
      }))
        await fill(field, value)
      if (
        driver === 'nginx' ||
        driver === 'docker' ||
        driver === 'caddy' ||
        driver === 'supervisor'
      )
        await accessible(page)
      const production = driver === 'docker' || driver === 'kubernetes'
      if (production) {
        await dialog.getByLabel('设为生产环境').check()
        await click('下一步')
        await expect(dialog.getByRole('alert')).toBeFocused()
        await expect(dialog.getByRole('alert')).toContainText('生产业务验收')
        await dialog.getByLabel('响应验证', { exact: true }).selectOption('json')
        await fill('pointer', '/data/ready')
        await dialog.getByLabel('预期类型', { exact: true }).selectOption('boolean')
        await fill('jsonValue', 'UP')
        await click('下一步')
        await expect(dialog.getByRole('alert')).toBeFocused()
        await expect(dialog.getByRole('alert')).toContainText('true')
        await fill('jsonValue', 'true')
        if (driver === 'kubernetes') {
          await dialog.getByLabel('响应验证', { exact: true }).selectOption('text')
          await expect(dialog.locator('[name=pointer]')).toHaveCount(0)
          await fill('textValue', 'ready')
        }
        await accessible(page)
        await page.screenshot({ path: info.outputPath('business-wizard-' + driver + '.png') })
      }
      await click('下一步')
      await fill('receiverPort', String(expected.port))
      await fill('rollout', String(expected.rolloutSeconds))
      const profile = expected.profile ?? expected.image
      for (const [name, value] of Object.entries(profile)) {
        if (['checksum', 'pools', 'package', 'kind'].includes(name)) continue
        await fill(name === 'project' ? 'composeProject' : name, String(value))
      }
      if (driver === 'kubernetes') await fill('kubernetes', expected.kubernetes)
      if (profile.checksum) {
        await dialog
          .getByLabel('选择本地文件计算摘要')
          .setInputFiles(
            'deploy/examples/runtime/' +
              (driver === 'nginx'
                ? 'nginx.conf'
                : driver === 'supervisor'
                  ? 'supervisorctl.conf'
                  : 'compose.yaml'),
          )
        await expect(dialog.getByLabel('基准文件摘要')).toHaveValue(profile.checksum)
      }
      if (profile.pools) {
        for (const i of [1, 2]) {
          const pool = profile.pools[i - 1]
          await dialog.getByLabel('主机 ' + i, { exact: true }).fill(pool.host)
          await dialog.getByLabel('端口 ' + i, { exact: true }).fill(String(pool.port))
          await dialog.getByLabel('权重 % ' + i, { exact: true }).fill(i === 1 ? '75' : '25')
        }
        await expect(dialog.getByText('合计 100%')).toBeVisible()
      }
      expect(
        await page
          .locator('.receiver-form .form-fields')
          .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      ).toBe(true)
      if (
        driver === 'nginx' ||
        driver === 'docker' ||
        driver === 'caddy' ||
        driver === 'supervisor'
      )
        await accessible(page)
      if (
        driver === 'traefik' ||
        driver === 'docker' ||
        driver === 'supervisor' ||
        driver === 'haproxy' ||
        driver === 'caddy'
      )
        await page.screenshot({ path: info.outputPath(driver + '-settings.png') })
      await click('核对配置')
      await expect(button('加入接入方案')).toBeVisible()
      if (production)
        await expect(dialog.locator('.receiver-summary')).toContainText(
          driver === 'docker' ? 'JSON 字段匹配' : '纯文本匹配',
        )
      if (
        driver === 'nginx' ||
        driver === 'docker' ||
        driver === 'caddy' ||
        driver === 'supervisor'
      )
        await accessible(page)
      if (driver === 'nginx') await page.screenshot({ path: info.outputPath('nginx-review.png') })
      const config = await file(page, '下载 config.json', 'config.json')
      expect(config).toEqual(driver === 'kubernetes' ? expected : hostConfig.parse(expected))
      if (profile.pools)
        expect(await file(page, '下载分流文件', 'orders.json')).toEqual(
          json('runtime/routes/orders'),
        )
      expect(sent).toEqual([])
      await submit('加入接入方案')
      await click('核对方案 4')
      await page.getByLabel('我已核对变更范围与目标').check()
      const plan = normalizePlan(await file(page, '下载接入方案', 'SHOP.connections.json'))
      const target = plan.changes.find(
        (c) => c.key === 'resource/' + expected.environment + '-deploy',
      )!
      if (production) {
        const check = plan.changes.find((c) => c.kind === 'http')!.values
        expect(plan.changes.find((c) => c.kind === 'webhook')!.values.production).toBe('yes')
        if (driver === 'docker')
          expect(check).toMatchObject({
            assertion: 'json',
            pointer: '/data/ready',
            valueType: 'boolean',
            jsonValue: 'true',
          })
        else {
          expect(check).toMatchObject({ assertion: 'text', textValue: 'ready' })
          expect(check.pointer).toBeUndefined()
        }
      }
      if (driver === 'kubernetes') expect(target.values.uid).toBe(expected.image.uid)
      else expect(target.values.profile).toBe(resolveHost(config).spec.runtime.profile)
      expect(sent).toHaveLength(1)
      expect(sent[0]).toContain('/connections/preview')
      const data = sent[0]!.split('/connections/preview')[1]!
      expect(data).not.toMatch(
        /127\.0\.0\.1|\/srv\/|nginx\.conf|9101|65532|compose\.yaml|receiverPort|serviceId/,
      )
      expect(JSON.parse(data)).toEqual(plan)
    },
  )
}
