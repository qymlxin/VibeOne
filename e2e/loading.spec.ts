import { test, expect } from '@playwright/test'
import { privateUrl } from './urls.ts'
import { desk } from './support.ts'

test('the private login loads only the shell while project screens load on demand', async ({
  page,
}) => {
  const scripts: string[] = []
  page.on('request', (r) => {
    if (r.resourceType() === 'script') scripts.push(new URL(r.url()).pathname)
  })
  await page.goto(privateUrl + '/#/WATCH/usage')
  await expect(page.locator('.access form')).toBeVisible()
  expect(scripts).toHaveLength(1)
  expect(scripts[0]).toMatch(/^\/assets\/index-.*\.js$/)
  const bytes = await page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .filter((e) => (e as PerformanceResourceTiming).initiatorType === 'script')
      .reduce((total, e) => total + (e as PerformanceResourceTiming).decodedBodySize, 0),
  )
  expect(bytes).toBeGreaterThan(0)
  expect(bytes).toBeLessThan(430000)
  const entry = await page.request.get(new URL(scripts[0]!, page.url()).href)
  expect(entry.ok()).toBeTruthy()
  expect(await entry.text()).not.toMatch(
    /启用时由部署主机生成独立凭据|外部服务密钥在部署主机上|仅通过 TLS 连接/,
  )
  scripts.length = 0
  await page.goto('/#/VO/runs')
  await expect(page.locator('h1')).toHaveText('AI 执行')
  expect(scripts.some((s) => s.includes('destinations-'))).toBeTruthy()
  expect(scripts.some((s) => /requirements-|connections-|setup-view-/.test(s))).toBeFalsy()
  await page.getByRole('button', { name: /^需求池/ }).click()
  await expect(page.locator('main.detail')).toBeVisible()
  expect(scripts.some((s) => s.includes('requirements-'))).toBeTruthy()
})
test('missing workspace assets preserve navigation, dark theme and deep links until explicit recovery', async ({
  page,
}, info) => {
  const { click, button } = desk(page)
  await page.setViewportSize({ width: 320, height: 740 })
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
  const target = '/#/VO/work/VO-125/design'
  const file = '**/assets/requirements-*.js'
  await page.route(file, (r) => r.abort())
  await page.goto(target)
  await expect(page.getByRole('alert')).toContainText('未保存的草稿')
  await expect(page.getByRole('alert')).not.toContainText('assets/')
  await expect(page).toHaveURL(new RegExp(target + '$'))
  expect(
    await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBeTruthy()
  await page.screenshot({ path: info.outputPath('upgrade-retry.png') })
  await page.unroute(file)
  await button('重新加载页面').focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('main.detail')).toContainText('VO-125')
  await expect(page).toHaveURL(new RegExp(target + '$'))
  await page.setViewportSize({ width: 1200, height: 820 })
  await page.route('**/assets/destinations-*.js', (r) => r.abort())
  await click('集成与插件')
  await expect(page.getByRole('alert')).toContainText('页面暂时无法加载')
  await page.getByRole('button', { name: /^需求池/ }).click()
  await expect(page.locator('main.detail')).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})
