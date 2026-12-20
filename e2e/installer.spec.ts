import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { readFileSync } from 'node:fs'
import { testKey } from '../tests/fixtures.ts'
import { desk } from './support.ts'
import { privateUrl } from './urls.ts'

async function readable(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy()
  expect(
    await page.locator('.install-plan').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBeTruthy()
  const results = await new AxeBuilder({ page }).include('.install-plan').analyze()
  expect(
    results.violations.map((v) => [v.id, v.nodes[0]?.target, v.nodes[0]?.failureSummary]),
  ).toEqual([])
}

test('an administrator reviews and downloads exact local deployment settings without sending any inputs', async ({
  page,
}, info) => {
  const { button, click } = desk(page)
  const field = (name: string) => page.getByLabel(name, { exact: true })
  await page.goto('/#/VO/integrations')
  const entry = button('安装 VibeOne 在本机准备 Compose、Helm 或 Linux 主机部署文件。')
  await entry.focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('h1')).toHaveText('安装 VibeOne')
  await expect(page.locator('.install-plan')).toBeVisible()
  const posted: string[] = []
  page.on('request', (r) => {
    if (r.method() !== 'GET' || (r.url() + ' ' + (r.postData() ?? '')).includes('vo-install'))
      posted.push(r.method() + ' ' + r.url())
  })
  const output = async (name: string) => {
    const download = button('下载文件')
    await expect(download).toBeDisabled()
    await page.locator('.install-ack input').check()
    const pending = page.waitForEvent('download')
    await download.click()
    const file = await pending
    expect(file.suggestedFilename()).toBe(name)
    const content = readFileSync(await file.path(), 'utf8')
    expect(await field('文件内容').textContent()).toBe(content)
    return content
  }
  await readable(page)
  await click('核对文件')
  await expect(field('站点域名')).toBeFocused()
  await click('填入示例参数')
  await click('核对文件')
  await expect(page.getByRole('alert')).toContainText('实际站点')
  await field('站点域名').fill('vo-install.corp.test')
  const image = 'vibeone:0.3.0-2200aa2211aa-amd64'
  await field('服务镜像').fill(image)
  await page.screenshot({ path: info.outputPath('install-workspace.png') })
  await click('核对文件')
  await expect(page.getByRole('heading', { name: /检查 vibeone/ })).toBeFocused()
  await readable(page)
  expect(await output('vibeone.compose.env')).toBe(
    'VIBEONE_IMAGE=' +
      image +
      '\nVIBEONE_ORIGIN=https://vo-install.corp.test\nVIBEONE_HOST_PORT=4318\n',
  )
  await click('返回编辑')
  await click('Kubernetes / Helm')
  await click('核对文件')
  await expect(field('服务镜像')).toBeFocused()
  const digest = 'registry.corp.test/team/vo-install@sha256:' + '1'.repeat(64)
  await field('服务镜像').fill(digest)
  await click('Ingress')
  await field('Ingress 类').fill('traefik')
  await field('TLS Secret').fill('vo-install-tls')
  await click('Gateway API')
  await field('网关名称').fill('vo-install')
  await field('HTTPS 监听器名称').fill('https')
  await click('切换主题')
  for (const width of [1050, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 760 })
    await readable(page)
  }
  await click('核对文件')
  await readable(page)
  const values = JSON.parse(await output('vibeone.values.json'))
  expect(values).toMatchObject({
    hostname: 'vo-install.corp.test',
    image: digest,
    credentials: 'vibeone-credentials',
  })
  expect(values.route).toEqual({ kind: 'gateway', gateway: 'vo-install', listener: 'https' })
  await page.screenshot({ path: info.outputPath('install-phone.png') })
  await click('返回集成')
  await entry.click()
  await expect(field('站点域名')).toHaveValue('')
  expect(posted).toEqual([])
})
test('the installer chunk can fail and be retried without losing the location', async ({
  page,
}) => {
  const file = '**/assets/install-view-*.js'
  await page.route(file, (r) => r.abort())
  await page.goto('/#/VO/install')
  await expect(page.getByRole('alert')).toContainText('安装向导加载失败')
  await page.unroute(file)
  await desk(page).click('重新加载')
  await expect(page.locator('.install-plan')).toBeVisible()
  await expect(page).toHaveURL(/#\/VO\/install$/)
})
test('a viewer gets an explanation without an entry or an installer chunk', async ({ page }) => {
  const chunks: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/assets/install-view-')) chunks.push(r.url())
  })
  const { click, button } = desk(page)
  await page.goto(privateUrl + '/#/ENGINE/install')
  await page.locator('.access form').waitFor()
  if (!(await page.getByLabel('访问密钥').isVisible())) await click('改用个人访问密钥')
  await page.getByLabel('访问密钥').fill(testKey('USER_WORKER_VIEWER'))
  await click('登录')
  await expect(page.getByRole('main')).toContainText('仅管理员可以准备部署文件')
  await click('返回集成')
  await expect(page.locator('h1')).toHaveText('集成与插件')
  await expect(button('安装 VibeOne 在本机准备 Compose、Helm 或 Linux 主机部署文件。')).toHaveCount(
    0,
  )
  expect(chunks).toEqual([])
})

test('a recovery plan inherits the installation without changing it and never submits customer data', async ({
  page,
}, info) => {
  const { click, button } = desk(page)
  const field = (name: string) => page.getByLabel(name, { exact: true })
  await page.goto('/#/VO/install')
  await expect(page.locator('.install-plan')).toBeVisible()
  const sent: string[] = []
  page.on('request', (r) => {
    if (r.method() !== 'GET' || (r.url() + ' ' + (r.postData() ?? '')).includes('dr-private'))
      sent.push(r.method())
  })
  await expect(button('备份与恢复')).toHaveCount(0)
  await click('Kubernetes / Helm')
  const image = 'registry.corp.test/dr-private/vo@sha256:' + '1'.repeat(64)
  await field('服务镜像').fill(image)
  await field('站点域名').fill('dr-private.corp.test')
  await field('命名空间').fill('dr-private')
  await field('数据卷声明 PVC').fill('dr-private-db')
  await button('备份与恢复').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Kubernetes 备份与恢复' })).toBeFocused()
  await expect(field('原数据卷 PVC')).toHaveValue('dr-private-db')
  await expect(field('任务镜像')).toHaveValue(image)
  await readable(page)
  await click('核对文件')
  await expect(field('快照编号')).toBeFocused()
  await field('快照编号').fill('dr-private-point')
  await field('归档卷 PVC').fill('dr-private-archive')
  await field('签名私钥 Secret').fill('vibeone-credentials')
  await click('核对文件')
  await expect(field('签名私钥 Secret')).toBeFocused()
  await field('签名私钥 Secret').fill('dr-private-sign')
  await page.screenshot({ path: info.outputPath('backup.png'), fullPage: true })
  await click('核对文件')
  await expect(field('文件内容')).toContainText('dr-private-sign')
  await expect(field('文件内容')).not.toContainText('dr-private.corp.test')
  await expect(button('下载文件')).toBeDisabled()
  await click('返回编辑')
  await click('恢复')
  await click('切换主题')
  await expect(field('验签公钥 Secret')).toHaveValue('')
  await field('验签公钥 Secret').fill('dr-private-public')
  await field('数据库 SHA-256').fill('2'.repeat(64))
  await field('新数据卷 PVC').fill('dr-private-db')
  await click('核对文件')
  await expect(field('新数据卷 PVC')).toBeFocused()
  await expect(page.getByRole('alert')).toContainText('新空卷')
  for (const width of [1050, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 770 })
    await readable(page)
  }
  await field('新数据卷 PVC').fill('dr-private-new')
  await click('核对文件')
  await expect(field('文件内容')).not.toContainText('dr-private-sign')
  await expect(field('本地核对命令')).not.toContainText('kubectl')
  await readable(page)
  await page.getByRole('checkbox').check()
  const pending = page.waitForEvent('download')
  await click('下载文件')
  const file = await pending
  expect(file.suggestedFilename()).toEqual('dr-private-point.restore.values.json')
  const content = readFileSync(await file.path(), 'utf8')
  expect(content).toEqual(await field('文件内容').textContent())
  expect(JSON.parse(content)).toEqual({
    action: 'restore',
    namespace: 'dr-private',
    snapshot: 'dr-private-point',
    image,
    pullSecret: '',
    source: 'dr-private-db',
    target: 'dr-private-new',
    archive: 'dr-private-archive',
    keySecret: 'dr-private-public',
    sha256: '2'.repeat(64),
  })
  await file.delete()
  await expect(page.getByRole('status').filter({ hasText: '任务尚未提交到集群' })).toBeVisible()
  await page.screenshot({ path: info.outputPath('restore.png'), fullPage: true })
  await click('返回安装方案')
  await expect(button('备份与恢复')).toBeFocused()
  await expect(field('站点域名')).toHaveValue('dr-private.corp.test')
  await click('备份与恢复')
  await expect(field('快照编号')).toHaveValue('')
  await expect(field('签名私钥 Secret')).toHaveValue('')
  await page.reload()
  await expect(field('站点域名')).toHaveValue('')
  expect(sent).toEqual([])
})

test('the Linux installer reviews only local manager and proxy settings and retains independent drafts', async ({
  page,
}, info) => {
  const { click, button } = desk(page)
  const field = (name: string) => page.getByLabel(name, { exact: true })
  await page.goto('/#/VO/install')
  await field('站点域名').fill('desk.corp.test')
  await field('服务镜像').fill('a-compose-only-value')
  const unexpected: string[] = []
  page.on('request', (request) => {
    if (
      request.method() !== 'GET' ||
      (request.url() + ' ' + (request.postData() ?? '')).includes('shop-edge')
    )
      unexpected.push(request.method())
  })
  await button('Linux 主机').focus()
  await page.keyboard.press('Enter')
  const title = page.locator('.install-layout form h2')
  await expect(title).toBeFocused()
  await expect(field('站点域名')).toHaveValue('desk.corp.test')
  await field('实例名称').fill('invalid/path')
  await click('核对文件')
  await expect(field('实例名称')).toBeFocused()
  await field('实例名称').fill('shop-edge')
  await field('主机端口').fill('4599')
  await field('站点域名').fill('shop-edge.corp.test')
  await field('Node.js 路径').selectOption('system')
  await click('PM2')
  await readable(page)
  await page.screenshot({ path: info.outputPath('workspace-host.png') })
  await click('核对文件')
  await expect(field('本地核对命令')).toContainText('--service pm2')
  await expect(button('下载文件')).toBeDisabled()
  await page.locator('.install-ack input').check()
  const pending = page.waitForEvent('download')
  await click('下载文件')
  const file = await pending
  expect(file.suggestedFilename()).toBe('vibeone-shop-edge.pm2.json')
  const text = readFileSync(await file.path(), 'utf8')
  expect(text).toBe(await field('文件内容').textContent())
  expect(text).not.toContain('a-compose-only-value')
  expect(JSON.parse(text).apps).toMatchObject([
    {
      script: '/usr/bin/node',
      instances: 1,
      env: { VIBEONE_ORIGIN: 'https://shop-edge.corp.test' },
    },
  ])
  await click('返回编辑')
  await click('Docker Compose')
  await expect(button('Docker Compose')).toBeFocused()
  await expect(field('服务镜像')).toHaveValue('a-compose-only-value')
  await expect(field('站点域名')).toHaveValue('desk.corp.test')
  await click('Linux 主机')
  await expect(field('站点域名')).toHaveValue('shop-edge.corp.test')
  await expect(field('Node.js 路径')).toHaveValue('system')
  await click('Traefik')
  await expect(field('Node.js 路径')).toHaveCount(0)
  await click('切换主题')
  for (const width of [1050, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 780 })
    await readable(page)
  }
  await click('核对文件')
  await expect(title).toBeFocused()
  await expect(button('下载文件')).toBeDisabled()
  await expect(field('文件内容')).toContainText('127.0.0.1:4599')
  await expect(field('本地核对命令')).toContainText('shop-edge.corp.test:443:127.0.0.1')
  await readable(page)
  await page.screenshot({ path: info.outputPath('workspace-host-320.png') })
  await click('返回编辑')
  await click('NGINX')
  await click('核对文件')
  await expect(field('文件内容')).toContainText('server_name shop-edge.corp.test;')
  await expect(button('下载文件')).toBeDisabled()
  await click('返回编辑')
  await click('systemd')
  await click('核对文件')
  await expect(field('文件内容')).toContainText('User=vo-shop-edge')
  await expect(field('文件内容')).toContainText('ExecStart=/usr/bin/node')
  expect(unexpected).toEqual([])
})
