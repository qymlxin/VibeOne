import { expect } from '@playwright/test'
import { scenario } from './chat-ui-fixture.mjs'

export function verifyStartup(env) {
  return scenario(env, async ({ page, button, click, fits }) => {
    const workspace = /\/assets\/workspace-[\w-]+\.js$/
    let requests = 0
    page.on('request', (r) => {
      if (workspace.test(r.url())) requests++
    })
    await page.goto(env.origin)
    await click('使用配对码')
    expect(requests).toBe(0)
    await page.goto(env.origin)
    const input = page.locator('input[name=key]')
    await input.fill('synthetically-invalid')
    await click('连接')
    await expect(page.getByRole('alert')).toBeVisible()
    expect(requests).toBe(0)
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.setViewportSize({ width: 320, height: 615 })
    let release
    const gate = new Promise((resolve) => {
      release = resolve
    })
    await page.route(
      workspace,
      async (route) => {
        await gate
        await route.fulfill({ status: 503, body: 'test' })
      },
      { times: 1 },
    )
    await input.fill(env.admin)
    await click('连接')
    try {
      await expect(button('加载工作台…')).toBeDisabled()
      await expect(input).toHaveValue('')
    } finally {
      release()
    }
    await expect(page.getByRole('alert')).toContainText('工作台资源加载失败')
    await expect(button('重新加载页面')).toBeFocused()
    await fits()
    expect(requests).toBe(1)
    await Promise.all([page.waitForEvent('load'), click('重新加载页面')])
    await expect(input).toHaveValue('')
    await input.fill(env.admin)
    await click('连接')
    await page.locator('.work>header').waitFor()
    await fits()
    expect(requests).toBe(2)
  })
}
