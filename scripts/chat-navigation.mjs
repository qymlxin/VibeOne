import { expect } from '@playwright/test'
import { scenario } from './chat-ui-fixture.mjs'

export function verifyNavigation(env) {
  return scenario(env, async ({ api, page, agent, command, button, click, login, modal, fits }) => {
    const a = await agent('claude')
    const solo = await command({
      type: 'session.create',
      title: '发布前检查',
      agentIds: ['steward'],
    })
    const group = await command({
      type: 'session.create',
      title: '支付网关 · 接口规范',
      agentIds: ['steward', a],
    })
    await command({ type: 'session.pin', id: solo, value: true })
    await login()
    const nav = page.getByRole('navigation', { name: '项目导航' })
    const item = (name) => nav.getByText(name, { exact: true })
    await item('发布前检查').click()
    await click('群聊')
    await expect(item('发布前检查')).toHaveCount(0)
    await item('支付网关 · 接口规范').click()
    await click('单聊')
    await expect(item('支付网关 · 接口规范')).toHaveCount(0)
    await click('全部')
    await expect(item('发布前检查')).toBeVisible()
    await fits()
    await click('成员目录')
    await expect(button('团队预设')).toBeVisible()
    await click('对话列表')
    await page.keyboard.press('Control+b')
    await expect(button('打开导航')).toBeVisible()
    await expect(button('成员目录')).toBeVisible()
    await page.keyboard.press('Control+b')
    await expect(item('发布前检查')).toBeVisible()
    await page.keyboard.press('Control+f')
    await expect(modal.getByRole('searchbox')).toBeFocused()
    await page.keyboard.press('Escape')
    await click('对话详情')
    await expect(button('关闭详情')).toBeVisible()
    await fits()
    await click('关闭详情')
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.setViewportSize({ width: 1040, height: 680 })
    await expect(nav).toBeVisible()
    await fits()
    await page.setViewportSize({ width: 320, height: 615 })
    await click('打开导航')
    await item('发布前检查').waitFor()
    await fits()
    await item('发布前检查').click()
    await expect(modal).toHaveCount(0)
    await expect(page.locator('header .caption')).toHaveText('发布前检查')
    await fits()
    const space = await api('space')
    expect(space.sessions.find((s) => s.id === group).turnCount).toBe(0)
    for (const id of [solo, group]) await command({ type: 'session.archive', id, value: true })
  })
}
