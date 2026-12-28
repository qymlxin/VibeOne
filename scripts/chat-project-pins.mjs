import { expect } from '@playwright/test'
import { scenario } from './chat-ui-fixture.mjs'

export function verifyProjectPins(env) {
  return scenario(env, async ({ page, button, click, login, viewer, modal, fits }) => {
    await login()
    await click('切换项目，当前 VibeOne')
    const pin = button('置顶项目 实验空间')
    const search = page.getByLabel('搜索内容')
    await search.fill('zzzz')
    await expect(modal).toContainText('没有匹配的项目')
    await search.fill('test')
    await expect(pin).toBeVisible()
    await pin.press('Enter')
    await expect(pin).toBeFocused()
    await expect(pin).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('region', { name: '置顶项目' })).toContainText('实验空间')
    await click('实验空间 TEST')
    await click('切换项目，当前 实验空间')
    await expect(page.getByRole('region', { name: '最近访问' })).toContainText('VibeOne')
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 320, height: 615 })
    await page.emulateMedia({ colorScheme: 'dark' })
    await login()
    await click('切换项目，当前 VibeOne')
    await expect(pin).toHaveAttribute('aria-pressed', 'true')
    await fits()
    await pin.press('Space')
    await expect(pin).toBeFocused()
    await expect(page.getByRole('region', { name: '最近访问' })).toContainText('实验空间')
    await click('置顶项目 VibeOne')
    await login(viewer)
    await click('切换项目，当前 VibeOne')
    await expect(button('置顶项目 VibeOne')).toHaveAttribute('aria-pressed', 'false')
    await expect(pin).toHaveCount(0)
    await page.addInitScript(() => {
      const set = Storage.prototype.setItem
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith('vo:projects:')) throw new Error('busy')
        return set.call(this, key, value)
      }
    })
    await login()
    await click('切换项目，当前 VibeOne')
    await pin.click()
    await expect(modal).toContainText('存储不可用')
    await page.keyboard.press('Escape')
    await click('切换项目，当前 VibeOne')
    await expect(pin).toHaveAttribute('aria-pressed', 'true')
    await fits()
  })
}
