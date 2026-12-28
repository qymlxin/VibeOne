import { expect } from '@playwright/test'
import { scenario } from './chat-ui-fixture.mjs'

export function verifyTabs(env) {
  return scenario(env, async ({ api, page, agent, command, button, click, login, fits }) => {
    const a = await agent('claude')
    const ids = []
    const name = (n) => '规划 ' + (n + 1) + (n === 9 ? ' · 移动端栏目导航与文字截断验证' : '')
    // The Host breaks same-millisecond updates by descending creation order.
    // Create the expected landing session last so login never opens a third tab.
    for (let n = 9; n >= 0; n--)
      ids.unshift(
        await command({
          type: 'session.create',
          title: name(n),
          agentIds: n % 2 ? ['steward', a] : ['steward'],
        }),
      )
    await command({ type: 'session.pin', id: ids[0], value: true })
    await login()
    const nav = page.getByRole('navigation', { name: '项目导航' })
    const select = (n) => nav.getByText(name(n), { exact: true }).click()
    const tab = (n) => page.getByRole('tab', { name: name(n), exact: true })
    const current = async (n) => {
      await expect(tab(n)).toHaveAttribute('aria-selected', 'true')
      await expect(page.locator('header .caption')).toHaveText(name(n))
    }
    const input = page.getByLabel('消息', { exact: true })
    await expect(page.locator('header .caption')).toHaveText(name(0))
    await select(0)
    await input.fill('规划的草稿')
    await select(1)
    await current(1)
    await expect(input).toHaveValue('')
    await input.fill('群聊讨论')
    await tab(1).press('ArrowLeft')
    await current(0)
    await expect(tab(0)).toBeFocused()
    await expect(input).toHaveValue('规划的草稿')
    await tab(0).press('End')
    await current(1)
    await expect(input).toHaveValue('群聊讨论')
    await tab(1).press('Delete')
    await expect(page.getByRole('tablist')).toHaveCount(0)
    await expect(button('管理对话')).toBeFocused()
    await expect(input).toHaveValue('规划的草稿')
    await select(1)
    await expect(input).toHaveValue('群聊讨论')
    for (let n = 2; n < 8; n++) await select(n)
    await tab(0).click()
    await select(8)
    await expect(tab(1)).toHaveCount(0)
    await expect(page.getByRole('tab')).toHaveCount(8)
    await select(9)
    await click('对话详情')
    await fits()
    await expect(tab(9)).toBeInViewport({ ratio: 0.98 })
    await click('关闭详情')
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.setViewportSize({ width: 320, height: 615 })
    await tab(9).press('ArrowRight')
    await current(0)
    await expect(tab(0)).toBeInViewport()
    await fits()
    await tab(0).press('ArrowLeft')
    await current(9)
    await expect(tab(9)).toBeInViewport({ ratio: 0.98 })
    await fits()
    await click('关闭页签 ' + name(9))
    await current(8)
    await expect(tab(8)).toBeFocused()
    const space = await api('space')
    for (const id of ids) {
      expect(space.sessions.find((s) => s.id === id)).toMatchObject({
        archived: false,
        turnCount: 0,
      })
      await command({ type: 'session.archive', id, value: true })
    }
  })
}
