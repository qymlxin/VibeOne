import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { engineLabels } from '../packages/contracts/catalog.ts'
import { selectedPrefixes } from '../packages/contracts/gateway-diff.ts'
import { checkTraffic, unwrapTemplate } from '../packages/contracts/gateway-rules.ts'
import { resolveHost } from '../apps/deployer/runtime/profile.ts'
import { renderSite } from '../apps/deployer/runtime/sites.ts'
import { packTraffic } from '../apps/deployer/runtime/traffic.ts'
import { stageBundle } from '../apps/deployer/runtime/bundles.ts'
import { desk } from './support.ts'

async function download(page: Page, action: string, name: string) {
  const promise = page.waitForEvent('download')
  await desk(page).click(action)
  const file = await promise
  try {
    expect(file.suggestedFilename()).toBe(name)
    return await readFile(await file.path())
  } finally {
    await file.delete()
  }
}
async function inspect(page: Page) {
  const { dialog } = desk(page)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(
    await dialog
      .locator('.form-fields,.gt-example,.gt-changes,.actions')
      .evaluateAll((rows) => rows.every((row) => row.scrollWidth <= row.clientWidth + 1)),
  ).toBe(true)
  const check = await new AxeBuilder({ page }).include('[role=dialog]').analyze()
  expect(check.violations.map((v) => [v.id, v.nodes[0]?.failureSummary])).toEqual([])
}
async function packageFiles(config: Buffer, template: Buffer, candidate: Buffer) {
  const root = await mkdtemp(join(tmpdir(), 'vo-gateways-prefix-browser-'))
  try {
    const source = join(root, 'orders.traffic.json')
    const file = join(root, 'orders.json')
    const output = join(root, 'traffic.oci')
    await writeFile(source, template, { mode: 0o600 })
    await writeFile(file, candidate, { mode: 0o600 })
    const digest = await packTraffic(source, file, output)
    const folder = await stageBundle(output, join(root, 'releases'), digest)
    const bytes = await readFile(join(folder, 'routes/orders.json'), 'utf8')
    expect(bytes).not.toMatch(/strip|private|header|probe|\/srv|9151|9152/)
    expect(JSON.parse(bytes)).toEqual(JSON.parse(candidate.toString()))
    const { profile, spec } = resolveHost(JSON.parse(config.toString()))
    if (!('pools' in profile)) throw Error('Missing gateway profile')
    const portable = unwrapTemplate(JSON.parse(template.toString()), 'SHOP')
    expect(portable.target).toEqual(spec.runtime)
    const stripPrefixes = selectedPrefixes(portable.paths)
    expect(renderSite(profile, { digest, ...JSON.parse(bytes), stripPrefixes })).toContain(
      'X-Forwarded-Prefix',
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

for (const [kind, width, theme] of [
  ['nginx', 1440, 'light'],
  ['traefik', 320, 'dark'],
  ['caddy', 1280, 'dark'],
  ['haproxy', 390, 'light'],
] as const)
  test(
    kind +
      ' keeps the selected public and upstream paths across setup, editing and packaging at ' +
      width +
      ' px',
    async ({ page }, info) => {
      await page.setViewportSize({ width, height: 840 })
      const { dialog, click, button, submit, fill } = desk(page)
      const sample = JSON.parse(
        readFileSync('deploy/examples/runtime/' + kind + '.json', 'utf8'),
      ).profile
      await page.goto('/#/VO/connections')
      await click('为新项目配置')
      await dialog.getByLabel('新装项目编号').fill('shop')
      await submit('开始配置')
      await page.evaluate((mode) => (document.documentElement.dataset.theme = mode), theme)
      await page.getByRole('button', { name: /^发布与网关/ }).click()
      const writes: string[] = []
      page.on('request', (r) => {
        if (r.method() !== 'GET') writes.push(r.url())
      })
      await click('接入向导')
      await dialog.getByText(engineLabels[kind], { exact: true }).click()
      await click('下一步')
      for (const [name, value] of Object.entries({
        environment: 'edge',
        title: '订单网关',
        owner: 'Ops',
        package: 'orders',
        workspace: 'https://delivery.example',
        endpoint: 'https://ops.example',
        health: 'https://shop.example/orders/ready',
        source: 'https://ci.example/shop/orders',
      }))
        await fill(name, value)
      await click('下一步')
      for (const [name, value] of Object.entries({
        name: 'orders',
        host: 'shop.example',
        home: '/srv/private',
        file: sample.file,
        probe: '/private-health',
        ...(kind === 'nginx' ? { config: sample.config, checksum: sample.checksum } : {}),
      }))
        await fill(name, value)
      for (const n of [1, 2]) {
        await dialog.getByLabel('主机 ' + n, { exact: true }).fill('private.internal')
        await dialog.getByLabel('端口 ' + n, { exact: true }).fill('915' + n)
      }
      const choice = dialog.getByRole('checkbox', { name: '转发时移除前缀' })
      const paths = dialog.locator('.gt-example code')
      const prefix = dialog.getByLabel('路径前缀')
      await expect(choice).toBeDisabled()
      await expect(choice).not.toBeChecked()
      await prefix.fill('/orders/')
      await expect(paths).toHaveText(['/orders/private-health', '/orders/private-health'])
      await page.keyboard.press('Tab')
      await expect(choice).toBeFocused()
      await page.keyboard.press('Space')
      await expect(paths).toHaveText(['/orders/private-health', '/private-health'])
      await prefix.fill('/')
      for (let i = 0; i < 2; i++) {
        await click('核对配置')
        await expect(dialog.getByRole('alert')).toBeFocused()
        await expect(dialog.getByRole('alert')).toContainText('根路径不能')
      }
      await prefix.fill('/orders/')
      await expect(choice).toBeChecked()
      await choice.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await inspect(page)
      await page.screenshot({ path: info.outputPath('prefix-single-' + width + '.png') })
      await click('核对配置')
      await expect(dialog.locator('.gt-path-line')).toContainText('移除前缀')
      const single = await download(page, '下载 config.json', 'config.json')
      const one = await download(page, '下载分流模板', 'orders.traffic.json')
      const initial = await download(page, '下载分流文件', 'orders.json')
      expect(JSON.parse(single.toString()).profile.stripPrefix).toBe(true)
      expect(JSON.parse(initial.toString())).toEqual({ traffic: [{ pool: 'blue', weight: 100 }] })
      expect(one.toString()).not.toMatch(/private|9151|9152|\/srv/)
      await packageFiles(single, one, initial)
      await click('上一步')
      await button('添加路径').press('Enter')
      await expect(prefix).toBeFocused()
      await expect(choice).toBeDisabled()
      await click('移除当前路径')
      await expect(prefix).toBeFocused()
      await expect(choice).toBeChecked()
      await click('添加路径')
      await prefix.fill('/orders/admin/')
      await expect(choice).not.toBeChecked()
      await dialog.getByLabel('允许 green').check()
      await dialog.getByLabel('green 权重 %').fill('100')
      const nav = dialog.getByLabel('编辑路径')
      // Record focus as each set of options becomes available, before the next paint.
      const focus = await nav.evaluateHandle((picker) => {
        const targets: (Element | null)[] = []
        const observer = new MutationObserver(() => {
          targets.push(document.activeElement)
          if (targets.length === 2) observer.disconnect()
        })
        observer.observe(picker, { childList: true })
        return targets
      })
      await button('添加路径').press('Enter')
      await expect(prefix).toBeFocused()
      expect(await prefix.evaluate((el, targets) => targets[0] === el, focus)).toBe(true)
      await button('移除当前路径').press('Enter')
      await expect(nav).toBeFocused()
      expect(await nav.evaluate((el, targets) => targets[1] === el, focus)).toBe(true)
      await focus.dispose()
      await click('添加路径')
      await prefix.fill('/billing/')
      await choice.press('Space')
      await expect(choice).toBeChecked()
      await expect(choice).toBeFocused()
      await expect(prefix).toHaveValue('/billing/')
      await dialog.getByLabel('允许 blue').check()
      await dialog.getByLabel('blue 权重 %').fill('100')
      await expect(paths).toHaveText(['/billing/private-health', '/private-health'])
      await nav.selectOption('1')
      await expect(paths).toHaveText([
        '/orders/admin/private-health',
        '/orders/admin/private-health',
      ])
      await nav.selectOption('0')
      await expect(choice).toBeChecked()
      await prefix.fill('/' + 'a'.repeat(88) + '/')
      await inspect(page)
      await prefix.fill('/orders/')
      await choice.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await page.screenshot({ path: info.outputPath('prefix-mixed-' + width + '.png') })
      if (kind === 'nginx') {
        await click('上一步')
        await click('上一步')
        await dialog.getByText('Docker', { exact: true }).click()
        await click('下一步')
        await click('下一步')
        await expect(choice).toHaveCount(0)
        await click('上一步')
        await click('上一步')
        await dialog.getByText(engineLabels[kind], { exact: true }).click()
        await click('下一步')
        await click('下一步')
        await nav.selectOption('0')
        await expect(choice).toBeChecked()
      }
      await click('核对配置')
      const preview = dialog.locator('.gt-path-line')
      await expect(preview).toHaveCount(3)
      await expect(preview.nth(0)).toContainText('移除前缀')
      await expect(preview.nth(1)).toContainText('保留前缀')
      await expect(preview.nth(2)).toContainText('移除前缀')
      await inspect(page)
      await preview.first().scrollIntoViewIfNeeded()
      await page.screenshot({ path: info.outputPath('prefix-review-' + width + '.png') })
      const mixed = await download(page, '下载 config.json', 'config.json')
      const { spec, profile } = resolveHost(JSON.parse(mixed.toString()))
      if (!('pools' in profile)) throw Error()
      expect(profile.stripPrefix).toBeUndefined()
      expect(selectedPrefixes(profile.paths!)).toEqual(['/orders/', '/billing/'])
      const current = await download(page, '下载分流文件', 'orders.json')
      const portable = await download(page, '下载分流模板', 'orders.traffic.json')
      expect(portable.toString() + current.toString()).not.toMatch(
        /private|9151|9152|\/srv|secrets/,
      )
      const template = unwrapTemplate(JSON.parse(portable.toString()), 'SHOP')
      expect(template.target).toEqual(spec.runtime)
      expect(selectedPrefixes(template.paths)).toEqual(['/orders/', '/billing/'])
      expect(checkTraffic(template.paths, JSON.parse(current.toString()))).toHaveLength(3)
      await page.keyboard.press('Escape')
      await expect(button('接入向导')).toBeFocused()
      await page.keyboard.press('Tab')
      await page.keyboard.press('Enter')
      const upload = dialog.getByLabel('选择模板文件')
      await upload.setInputFiles({
        name: 'orders.traffic.json',
        mimeType: 'application/json',
        buffer: portable,
      })
      await expect(dialog.getByRole('heading', { name: '调整权重' })).toBeFocused()
      await expect(choice).toHaveCount(0)
      await expect(dialog).toContainText('移除前缀 · 由接收器策略固定')
      await expect(paths).toHaveText(['/orders/42?detail=1', '/42?detail=1'])
      await nav.selectOption('1')
      await expect(paths).toHaveText(['/orders/admin/42?detail=1', '/orders/admin/42?detail=1'])
      await expect(dialog).toContainText('保留前缀 · 由接收器策略固定')
      await nav.selectOption('0')
      await dialog.getByLabel('blue 权重 %').fill('75')
      await dialog.getByLabel('green 权重 %').fill('25')
      await inspect(page)
      await click('比较变更')
      await expect(dialog.locator('.gt-change').first()).toContainText('移除前缀')
      await expect(dialog.locator('.gt-change').nth(1)).toContainText('保留前缀')
      await expect(dialog.locator('.gt-change').first()).toContainText('green 25%')
      await inspect(page)
      await page.screenshot({ path: info.outputPath('prefix-comparison-' + width + '.png') })
      const candidate = await download(page, '下载候选文件', 'orders.json')
      expect(candidate.toString()).not.toMatch(/strip|private|header/)
      expect(checkTraffic(template.paths, JSON.parse(candidate.toString()))[0]!.traffic[1]).toEqual(
        { pool: 'green', weight: 25 },
      )
      await packageFiles(mixed, portable, candidate)
      await page.keyboard.press('Escape')
      await expect(button('调整分流')).toBeFocused()
      expect(writes).toEqual([])
      expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toMatch(
        /private\.internal|private-health|orders\.traffic|orders\/admin/,
      )
    },
  )
