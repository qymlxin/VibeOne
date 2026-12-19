import { readFileSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import { test, expect, type Page } from '@playwright/test'
import { resolveHost } from '../apps/deployer/runtime/profile.ts'
import { checkTraffic, unwrapTemplate } from '../packages/contracts/gateway-rules.ts'
import { desk } from './support.ts'

async function download(page: Page, label: string, filename: string) {
  const requested = page.waitForEvent('download')
  await desk(page).click(label)
  const file = await requested
  expect(file.suggestedFilename()).toBe(filename)
  const bytes = readFileSync(await file.path())
  await file.delete()
  return bytes
}
async function checkDialog(page: Page) {
  const dialog = page.getByRole('dialog')
  expect(
    await dialog.locator('.form-fields').evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
  ).toBe(true)
  const scan = await new AxeBuilder({ page }).include('[role=dialog]').analyze()
  expect(
    scan.violations.map((v) => [
      v.id,
      v.nodes.slice(0, 2).map((n) => [n.target, n.failureSummary]),
    ]),
  ).toEqual([])
}

test('per-path policy review and offline template editing never send private details or publish a release', async ({
  page,
}, info) => {
  const { dialog, button, click, fill, submit } = desk(page)
  await page.goto('/#/VO/connections')
  await click('为新项目配置')
  await dialog.getByLabel('新装项目编号').fill('shop')
  await submit('开始配置')
  await page.getByRole('button', { name: /^发布与网关/ }).click()
  const writes: string[] = []
  page.on('request', (request) => {
    if (request.method() !== 'GET') writes.push(request.url() + ' ' + request.postData())
  })
  await click('接入向导')
  await dialog.getByText('Traefik', { exact: true }).click()
  await click('下一步')
  for (const [name, value] of Object.entries({
    environment: 'edge',
    title: '灰度网关',
    owner: 'Ops',
    package: 'orders',
    workspace: 'https://delivery.example',
    endpoint: 'https://ops.example',
    health: 'https://shop.example/orders/healthz',
    source: 'https://ci.example/shop/orders',
  }))
    await fill(name, value)
  await click('下一步')
  for (const [name, value] of Object.entries({
    name: 'orders',
    prefix: '/orders/',
    host: 'shop.example',
    home: '/srv/private',
    file: '/srv/routes/private.yaml',
  }))
    await fill(name, value)
  for (const n of [1, 2]) {
    await dialog.getByLabel('主机 ' + n, { exact: true }).fill('private.internal')
    await dialog.getByLabel('端口 ' + n, { exact: true }).fill('915' + n)
  }
  await page.setViewportSize({ width: 320, height: 800 })
  await button('添加路径').focus()
  await page.keyboard.press('Enter')
  const prefix = dialog.getByLabel('路径前缀')
  await expect(prefix).toBeFocused()
  await prefix.fill('/orders/admin/')
  await click('核对配置')
  await expect(dialog.getByRole('alert')).toBeFocused()
  await dialog.getByLabel('允许 green').check()
  await dialog.getByLabel('green 权重 %').fill('100')
  await expect(dialog.getByLabel('blue 权重 %')).toBeDisabled()
  await click('添加路径')
  await prefix.fill('/orders/admin/')
  await dialog.getByLabel('允许 blue').check()
  await dialog.getByLabel('blue 权重 %').fill('100')
  await click('核对配置')
  await expect(dialog.getByRole('alert')).toContainText('唯一')
  await click('移除当前路径')
  await expect(dialog.getByLabel('编辑路径')).toBeFocused()
  await expect(prefix).toHaveValue('/orders/admin/')
  await checkDialog(page)
  await dialog.getByLabel('green 权重 %').scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('gateway-permissions.png') })
  await click('核对配置')
  await expect(button('下载分流模板')).toBeVisible()
  await checkDialog(page)
  const config = JSON.parse((await download(page, '下载 config.json', 'config.json')).toString())
  const { profile, spec } = resolveHost(config)
  if (!('pools' in profile)) throw Error()
  expect(profile.paths?.map((p) => p.pools)).toEqual([['blue', 'green'], ['green']])
  const first = await download(page, '下载分流文件', 'orders.json')
  const buffer = await download(page, '下载分流模板', 'orders.traffic.json')
  expect(buffer.toString() + first.toString()).not.toMatch(
    /private|9151|9152|\/srv|entryPoint|receiverPort|secrets/,
  )
  const source = unwrapTemplate(JSON.parse(buffer.toString()), 'SHOP')
  expect(source.target).toEqual(spec.runtime)
  expect(source.digest).toBeUndefined()
  expect(checkTraffic(source.paths, JSON.parse(first.toString()))).toHaveLength(2)
  await page.keyboard.press('Escape')
  await expect(button('接入向导')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(button('调整分流')).toBeFocused()
  await page.keyboard.press('Enter')
  const upload = dialog.getByLabel('选择模板文件')
  await checkDialog(page)
  for (const invalid of [
    Buffer.from('{'),
    Buffer.from('{'),
    Buffer.alloc(65537),
    Buffer.from(JSON.stringify({ ...source, project: 'OTHER' })),
    Buffer.from(JSON.stringify(config)),
  ]) {
    await upload.focus()
    await expect(upload).toBeFocused()
    await upload.setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: invalid })
    await expect(dialog.getByRole('alert')).toBeFocused()
    await expect(button('比较变更')).toHaveCount(0)
  }
  const imported = { ...source, digest: 'sha256:' + 'a'.repeat(64) }
  await upload.setInputFiles({
    name: 'orders.traffic.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(imported)),
  })
  await expect(dialog.getByRole('heading', { name: '调整权重' })).toBeFocused()
  await expect(dialog).toContainText('参照制品 · aaaaaaaaaaaa')
  await click('比较变更')
  await expect(dialog.getByRole('alert')).toContainText('相同')
  await dialog.getByLabel('编辑路径').selectOption('1')
  await expect(dialog.getByLabel('blue 权重 %')).toHaveCount(0)
  await dialog.getByLabel('编辑路径').selectOption('0')
  const blue = dialog.getByLabel('blue 权重 %'),
    green = dialog.getByLabel('green 权重 %')
  await blue.fill('80')
  await click('比较变更')
  await expect(dialog.getByRole('alert')).toBeFocused()
  await click('恢复模板权重')
  await expect(blue).toHaveValue('100')
  await blue.fill('75')
  await green.fill('25')
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
  await checkDialog(page)
  await page.screenshot({ path: info.outputPath('gateway-edit.png') })
  await click('比较变更')
  await expect(dialog.getByRole('heading', { name: '核对变更' })).toBeFocused()
  await expect(dialog).toContainText('1 / 2 条路径有变化')
  await click('返回编辑')
  await expect(blue).toHaveValue('75')
  await click('比较变更')
  for (const [width, theme] of [
    [320, 'dark'],
    [390, 'light'],
    [1410, 'light'],
  ] as const) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
    await page.setViewportSize({ width, height: 850 })
    await checkDialog(page)
    await page.screenshot({ path: info.outputPath('gateway-review-' + width + '.png') })
  }
  const revised = await download(page, '下载候选文件', 'orders.json')
  expect(checkTraffic(source.paths, JSON.parse(revised.toString()))).toEqual([
    {
      prefix: '/orders/',
      traffic: [
        { pool: 'blue', weight: 75 },
        { pool: 'green', weight: 25 },
      ],
    },
    { prefix: '/orders/admin/', traffic: [{ pool: 'green', weight: 100 }] },
  ])
  await page.keyboard.press('Escape')
  await expect(button('调整分流')).toBeFocused()
  await click('调整分流')
  await expect(button('比较变更')).toHaveCount(0)
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toMatch(
    /private\.internal|orders\.traffic|orders\/admin/,
  )
  expect(writes).toEqual([])
})
