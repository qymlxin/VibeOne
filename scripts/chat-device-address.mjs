import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { expect } from '@playwright/test'
import { QRCodeSVG } from 'qrcode.react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// This HTTPS page is entirely synthetic. Fulfill every request in memory or
// from the disposable build. Never contact a site or override TLS validation.
export async function verifyDeviceAddress(browser) {
  const origin = 'https://work.example.org:8443'
  const address = origin + '/'
  const expected = renderToStaticMarkup(
    createElement(QRCodeSVG, { value: address, level: 'M', marginSize: 4 }),
  )
  const matrix = Array.from(expected.matchAll(/ d="([^"]+)"/g), (match) => match[1])
  assert.equal(matrix.length, 2)
  for (const missing of [false, true]) {
    const page = await browser.newPage({
      viewport: { width: 1180, height: 820 },
      colorScheme: missing ? 'light' : 'dark',
      serviceWorkers: 'block',
    })
    try {
      const faults = []
      let attempts = 0
      let issued = false
      let available = true
      page.on('pageerror', () => faults.push('page error'))
      page.setDefaultTimeout(8000)
      const button = (name) => page.getByRole('button', { name, exact: true })
      const prompt = button('显示站点二维码')
      const image = page.getByRole('img', { name: '站点入口二维码' })
      const code = 'a'.repeat(20)
      await page.route('**/*', async (route, request) => {
        const url = new URL(request.url())
        const path = url.pathname
        function reject() {
          faults.push('Unexpected request')
          return route.abort()
        }
        if (url.origin !== origin) return reject()
        if (request.isNavigationRequest() && path === '/p/example')
          return route.fulfill({
            path: fileURLToPath(new URL('../apps/web/chat/dist/index.html', import.meta.url)),
            headers: { 'Referrer-Policy': 'no-referrer' },
          })
        if (url.search) return reject()
        if (/^\/assets\/(?:apps\/)?[\w.-]+$/.test(path)) {
          if (request.method() !== 'GET' || request.headers().authorization) return reject()
          if (path.startsWith('/assets/devices-qr-')) {
            attempts++
            if (missing) return route.abort()
          }
          return route.fulfill({
            path: fileURLToPath(new URL('../apps/web/chat/dist' + path, import.meta.url)),
          })
        }
        if (request.headers().authorization !== 'Bearer synthetic-owner') return reject()
        const devices = '/v1/projects/VO/devices'
        if (path === devices && request.method() === 'POST') {
          if (request.postDataJSON()?.action !== 'start' || issued) return reject()
          issued = true
          return route.fulfill({ json: { code, id: 'test', expiresAt: Date.now() + 180000 } })
        }
        if (request.method() !== 'GET') return reject()
        if (path === devices) {
          if (!available) return route.fulfill({ status: 503 })
          const now = Date.now()
          const rows = issued ? [{ id: 'test', state: 'issued', expiresAt: now + 180000 }] : []
          return route.fulfill({ json: { now, devices: rows } })
        }
        if (path === '/v1/me')
          return route.fulfill({
            json: {
              host: 'server',
              user: { id: 'owner', name: '合成用户' },
              projects: [{ id: 'VO', name: '合成项目', role: 'admin' }],
            },
          })
        if (path === '/v1/projects/VO/space')
          return route.fulfill({ json: { agents: [], sessions: [], engines: [] } })
        if (path.startsWith('/v1/me/activity/'))
          return route.fulfill({
            json: { counts: { active: 0, recent: 0, waiting: 0 }, items: [] },
          })
        return reject()
      })
      await page.goto(origin + '/p/example?code=sample#ignored')
      await page.locator('input[name=key]').fill('synthetic-owner')
      await expect(prompt).toHaveCount(0)
      assert.equal(attempts, 0)
      await button('连接').click()
      await page.locator('nav').getByRole('button', { name: /^设置/ }).click()
      await button('我的设备').click()
      await expect(prompt).toBeVisible()
      assert.equal(attempts, 0)
      await page.setViewportSize({ width: 320, height: 660 })
      await prompt.focus()
      await page.keyboard.press('Enter')
      await expect(page.getByText(address, { exact: true })).toBeVisible()
      if (missing) {
        await expect(page.getByText(/二维码未能加载/)).toBeVisible()
        await expect(image).toHaveCount(0)
      } else {
        await expect(image).toBeVisible()
        assert.deepEqual(
          await image.locator('path').evaluateAll((paths) => paths.map((p) => p.getAttribute('d'))),
          matrix,
        )
        await expect(image.locator('image,a,script')).toHaveCount(0)
        assert.ok((await image.boundingBox()).width >= 180)
      }
      assert.equal(attempts, 1)
      assert.equal(issued, false)
      assert.ok(
        await page
          .locator('.sheet:has(.device-address)')
          .evaluate((sheet) => sheet.scrollWidth <= sheet.clientWidth + 1),
      )
      await expect(button('收起站点二维码')).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(button('添加设备')).toBeFocused()
      await expect(button('添加设备')).toBeInViewport()
      await page.keyboard.press('Shift+Tab')
      await expect(button('收起站点二维码')).toBeFocused()
      await page.keyboard.press('Space')
      await expect(prompt).toBeFocused()
      await expect(page.getByText(address, { exact: true })).toHaveCount(0)
      if (!missing) {
        await prompt.click()
        available = false
        await button('刷新设备').click()
        await expect(page.getByText(/连接中断/)).toBeVisible()
        await expect(image).toHaveCount(0)
        await expect(prompt).toHaveCount(0)
        available = true
        await button('刷新设备').click()
        await expect(prompt).toBeVisible()
        await prompt.click()
        await expect(image).toBeVisible()
        await button('添加设备').click()
        await expect(page.getByLabel('配对码', { exact: true })).toBeVisible()
        await expect(prompt).toHaveCount(0)
        await expect(image).toHaveCount(0)
        assert.equal(attempts, 1)
        assert.equal(issued, true)
      }
      assert.deepEqual(faults, [])
    } finally {
      await page.close()
    }
  }
}
