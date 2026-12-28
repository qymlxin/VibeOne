import { expect } from '@playwright/test'
import { scenario } from './chat-ui-fixture.mjs'

export function verifyWindow(env) {
  return scenario(
    env,
    async ({ command, page, click, button, modal, poll, finish, login, fits }) => {
      const id = await command({
        type: 'session.create',
        title: '长对话演练',
        agentIds: ['steward'],
      })
      for (let i = 1; i <= 88; i++) {
        await command({ type: 'turn.send', id, text: '演练任务 ' + i })
        await finish(await poll(), { answer: i === 41 ? '定位_早期' : '回复 ' + i })
      }
      const other = await command({
        type: 'session.create',
        title: '保留草稿',
        agentIds: ['steward'],
      })
      await login()
      const input = page.getByLabel('消息', { exact: true })
      await input.fill('不要丢弃')
      const reads = []
      page.on('request', (r) => {
        if (r.url().includes('/sessions/' + id + '?')) reads.push(r.url())
      })
      await page.keyboard.press('Control+k')
      await modal.getByRole('searchbox').fill('定位_早期')
      await click('查找历史消息')
      await modal.locator('.lookup-hit').click()
      await expect(page.locator('#turn-41')).toBeFocused()
      await expect(page.locator('article')).toHaveCount(40)
      expect(reads.filter((path) => path.includes('before=')).length).toBe(1)
      await input.fill('另一份草稿')
      await page.setViewportSize({ width: 320, height: 615 })
      await fits()
      await click('上一页')
      await expect(page.locator('#turn-20')).toBeFocused()
      await expect(page.locator('article')).toHaveCount(20)
      await expect(button('上一页')).toBeDisabled()
      await click('下一页')
      await expect(page.locator('#turn-21')).toBeFocused()
      await click('下一页')
      await expect(page.locator('#turn-61')).toBeFocused()
      await expect(button('下一页')).toBeDisabled()
      await expect(input).toHaveValue('另一份草稿')
      await click('回到最新')
      await expect(page.locator('#turn-88')).toBeInViewport()
      await expect(page.getByLabel('历史定位')).toHaveCount(0)
      const nav = page.getByRole('group', { name: '轮次索引' })
      const dot = (seq) => nav.getByRole('button', { name: '第 ' + seq + ' 轮', exact: true })
      const tip = page.locator('.turn-peek')
      await expect(nav.getByRole('button')).toHaveCount(40)
      await expect(dot(88)).toHaveAttribute('aria-current', 'step')
      await dot(88).press('Home')
      await expect(dot(49)).toBeFocused()
      await expect(tip).toContainText('演练任务 49')
      await expect(tip).toContainText('回复 49')
      await fits()
      await dot(49).press('ArrowDown')
      await expect(dot(50)).toBeFocused()
      await dot(50).press('Escape')
      await expect(tip).toHaveCount(0)
      await dot(50).press('ArrowUp')
      await dot(49).press('Enter')
      await expect(page.locator('#turn-49')).toBeFocused()
      await expect(dot(49)).toHaveAttribute('aria-current', 'step')
      await click('加载更早记录')
      await expect(page.locator('article')).toHaveCount(80)
      await expect(nav.getByRole('button')).toHaveCount(40)
      await nav.locator('[tabindex="0"]').press('Home')
      await expect(dot(9)).toBeFocused()
      await dot(9).press('End')
      await expect(dot(88)).toBeFocused()
      await dot(88).press('Home')
      await dot(9).click()
      await expect(page.locator('#turn-9')).toBeFocused()
      await expect(page.locator('#turn-9')).toBeInViewport()
      await dot(33).click()
      await expect(page.locator('#turn-33')).toBeFocused()
      await expect(page.locator('#turn-33')).toBeInViewport()
      await click('返回最新消息')
      await expect(page.locator('#turn-88')).toBeInViewport()
      await expect(dot(88)).toHaveAttribute('aria-current', 'step')
      await expect(input).toHaveValue('另一份草稿')
      await page.setViewportSize({ width: 1280, height: 760 })
      await page.locator('nav').getByText('保留草稿', { exact: true }).click()
      await expect(input).toHaveValue('不要丢弃')
      for (const sid of [id, other])
        await command({ type: 'session.archive', id: sid, value: true })
    },
  )
}
