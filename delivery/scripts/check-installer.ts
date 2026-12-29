import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { prepareHost } from '../packages/contracts/host-values.ts'
import { checkAcceptance } from './check-acceptance.ts'
import { checkBrowserNotices } from './browser-notices.ts'
import { chromium } from '@playwright/test'

// Open only a local, already verified release artifact. Never enable outbound traffic.
assert.ok(process.argv.length <= 3, 'Expected an optional path to install.html')
const file = resolve(process.argv[2] ?? 'prototype/delivery/install.html')
const html = readFileSync(file, 'utf8')
const pin = (selector: string) => {
  const parts = [
    ...html.matchAll(new RegExp('<' + selector + '>([\\s\\S]*?)</' + selector + '>', 'g')),
  ]
  assert.equal(parts.length, 1)
  return "'sha256-" + createHash('sha256').update(parts[0]![1]!).digest('base64') + "'"
}
const policy = [
  "default-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "connect-src 'none'",
  'script-src ' + pin('script'),
  'style-src ' + pin('style'),
  'img-src data:',
  'font-src data:',
].join('; ')
assert.ok(html.includes('<meta http-equiv="Content-Security-Policy" content="' + policy + '">'))
const browser = await chromium.launch({
  channel:
    process.env.VIBEONE_BROWSER ??
    (process.platform === 'darwin' && !process.env.CI ? 'chrome' : undefined),
})
try {
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block' })
  const page = await context.newPage()
  const errors: string[] = []
  context.on('request', (r) => {
    if (!['file:', 'data:', 'blob:'].includes(new URL(r.url()).protocol))
      errors.push('external request')
  })
  page.on('pageerror', (e) => errors.push(e.name))
  page.on('console', (e) => {
    if (e.type() === 'error') errors.push(e.text().slice(0, 100))
  })
  page.setDefaultTimeout(6000)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const field = (name: string) => page.getByLabel(name, { exact: true })
  const download = async (name: string) => {
    await button('核对文件').click()
    assert.equal(await button('下载文件').isDisabled(), true)
    await page.getByRole('checkbox').check()
    const pending = page.waitForEvent('download')
    await button('下载文件').click()
    const out = await pending
    assert.equal(out.suggestedFilename(), name)
    const saved = readFileSync(await out.path(), 'utf8')
    assert.equal(saved, await field('文件内容').textContent())
    await out.delete()
    return saved
  }
  await page.goto(pathToFileURL(file).href)
  const notices = JSON.parse(
    (await page.locator('script#third-party-notices[type="application/json"]').textContent())!,
  ) as Parameters<typeof checkBrowserNotices>[0]
  checkBrowserNotices(notices)
  assert.ok(notices.every((item) => item.files.some((file) => file.text.trim().length > 0)))
  await field('站点域名').waitFor()
  assert.ok(
    await page
      .locator('img:visible')
      .evaluate((el) => el instanceof HTMLImageElement && el.naturalWidth > 0),
  )
  const hostname = 'desk.corp.test'
  const image = 'vibeone:0.3.0-aaccee123456-arm64'
  await field('站点域名').fill(hostname)
  await field('服务镜像').fill(image)
  assert.equal(
    await download('vibeone.compose.env'),
    'VIBEONE_IMAGE=' +
      image +
      '\nVIBEONE_ORIGIN=https://' +
      hostname +
      '\nVIBEONE_HOST_PORT=4318\n',
  )
  await button('返回编辑').click()
  await page.setViewportSize({ width: 320, height: 750 })
  await button('切换主题').click()
  await button('Kubernetes / Helm').click()
  const remote = 'registry.corp.test/orders/vibeone@sha256:' + 'a'.repeat(64)
  await field('服务镜像').fill(remote)
  await button('Gateway API').click()
  await field('网关名称').fill('orders')
  await field('HTTPS 监听器名称').fill('secure')
  const helm = JSON.parse(await download('vibeone.values.json'))
  assert.equal(helm.hostname, hostname)
  assert.equal(helm.image, remote)
  assert.deepEqual(helm.route, { kind: 'gateway', gateway: 'orders', listener: 'secure' })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await button('返回编辑').click()
  await button('备份与恢复').click()
  assert.equal(await field('任务镜像').inputValue(), remote)
  await field('快照编号').fill('week-20281220')
  await field('归档卷 PVC').fill('orders-archive')
  await field('签名私钥 Secret').fill('orders-signer')
  const backup = JSON.parse(await download('week-20281220.backup.values.json'))
  assert.equal(backup.source, 'vibeone-data')
  assert.equal(backup.keySecret, 'orders-signer')
  assert.equal(backup.target, undefined)
  assert.equal(backup.sha256, undefined)
  for (const [name, action] of [
    ['校验', 'verify'],
    ['演练', 'drill'],
    ['恢复', 'restore'],
  ] as const) {
    await button('返回编辑').click()
    await button(name).click()
    const key = field('验签公钥 Secret')
    assert.equal(await key.inputValue(), '')
    await key.fill('orders-trust')
    await field('数据库 SHA-256').fill('3'.repeat(64))
    if (action === 'restore') await field('新数据卷 PVC').fill('orders-restored')
    const plan = JSON.parse(await download('week-20281220.' + action + '.values.json'))
    assert.equal(plan.action, action)
    assert.equal(plan.sha256, '3'.repeat(64))
    assert.equal(plan.keySecret, 'orders-trust')
    assert.equal(plan.source, action === 'restore' ? 'vibeone-data' : undefined)
    assert.equal(plan.target, action === 'restore' ? 'orders-restored' : undefined)
    assert.ok(!(await field('本地核对命令').textContent())?.includes('kubectl'))
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await button('返回安装方案').click()
  assert.equal(await field('网关名称').inputValue(), 'orders')
  await button('Linux 主机').click()
  assert.equal(await field('站点域名').inputValue(), hostname)
  await field('实例名称').fill('shop')
  await field('主机端口').fill('4599')
  const site = field('站点域名')
  await site.fill('xn--x.corp.test')
  await button('核对文件').click()
  assert.equal(await site.getAttribute('aria-invalid'), 'true')
  assert.ok(await site.evaluate((el) => el === document.activeElement))
  await site.fill('xn--fiqs8s.test')
  await button('核对文件').click()
  assert.match(
    (await field('文件内容').textContent()) ?? '',
    /VIBEONE_ORIGIN=https:\/\/xn--fiqs8s\.test\n/,
  )
  await button('返回编辑').click()
  await site.fill(hostname)
  for (const [kind, title] of [
    ['systemd', 'systemd'],
    ['pm2', 'PM2'],
    ['nginx', 'NGINX'],
    ['traefik', 'Traefik'],
  ] as const) {
    await button(title).click()
    const output = prepareHost({ kind, release: 'shop', hostname, port: '4599', node: 'local' })
    assert.ok('file' in output)
    assert.equal(await download(output.file), output.content)
    assert.equal(await field('本地核对命令').textContent(), output.check)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await button('返回编辑').click()
  }
  await button('Kubernetes / Helm').click()
  assert.equal(await field('网关名称').inputValue(), 'orders')
  await button('Linux 主机').click()
  assert.equal(await field('主机端口').inputValue(), '4599')
  await page.reload()
  assert.equal(await field('站点域名').inputValue(), '')
  assert.equal(await field('服务镜像').inputValue(), '')
  await checkAcceptance(page, file, html)
  assert.deepEqual(errors, [])
  console.log(
    'Offline installer • pinned code and styles, no network, brand, IDNA, exact Compose, Gateway, four recovery and four native host downloads and reset passed',
  )
} finally {
  await browser.close()
}
