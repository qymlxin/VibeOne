import { expect } from '@playwright/test'
import { scenario } from './chat-ui-fixture.mjs'

export function verifyOrganization(env) {
  return scenario(
    env,
    async ({ page, login, command, api, button, click, modal, viewer, fits }) => {
      const title = '展示分组验证'
      const id = await command({ type: 'session.create', title, agentIds: ['steward'] })
      const group = page.getByRole('region', { name: '分组 体验走查' })
      const input = page.getByLabel('展示分组', { exact: true })
      const pinned = page.getByRole('region', { name: '置顶成员' })
      const save = '保存整理'
      await login()
      await click('成员目录')
      await click('整理成员 管家')
      await expect(input).toBeFocused()
      await input.fill('长'.repeat(25))
      await expect(button(save)).toBeDisabled()
      await input.fill(' 体验走查 ')
      await modal.getByRole('checkbox').check()
      await click(save)
      await expect(pinned).toContainText('管家')
      await expect(button('整理成员 管家')).toBeFocused()
      await click('整理成员 管家')
      await modal.getByRole('checkbox').uncheck()
      // Move focus as soon as the new group appears, before the next paint.
      await page.evaluate(() => {
        const inserted = new MutationObserver(() => {
          const heading = document.querySelector('[aria-label="分组 体验走查"] h4 button')
          if (!heading || document.querySelector('[role=dialog]')) return
          inserted.disconnect()
          heading.focus()
        })
        inserted.observe(document.body, { childList: true, subtree: true })
      })
      await click(save)
      await expect(group).toContainText('管家')
      const heading = group.getByRole('button', { name: '体验走查' })
      await page.evaluate(
        () =>
          new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
      )
      await expect(heading).toBeFocused()
      await page.keyboard.press('Space')
      await expect(heading).toHaveAttribute('aria-expanded', 'false')
      await expect(button('管家')).toHaveCount(0)
      await page.keyboard.press('Enter')
      await expect(heading).toHaveAttribute('aria-expanded', 'true')
      await click('对话列表')
      await click('管理 ' + title)
      await click('整理对话')
      await page.getByLabel('复用分组').selectOption('体验走查')
      await click(save)
      await expect(group).toContainText(title)
      await expect(button('管理 ' + title)).toBeFocused()
      await click('管理 ' + title)
      await click('置顶对话')
      await expect(group).toHaveCount(0)
      await click('管理 ' + title)
      await click('取消置顶')
      await expect(group).toContainText(title)
      await click('选择项目')
      await click('实验空间 TEST')
      await click('成员目录')
      await expect(button('整理成员 管家')).toBeVisible()
      await expect(group).toHaveCount(0)
      await login(viewer)
      await expect(button('管理 ' + title)).toBeVisible()
      await expect(group).toHaveCount(0)
      await page.setViewportSize({ width: 320, height: 615 })
      await page.emulateMedia({ colorScheme: 'dark' })
      await login()
      await click('打开导航')
      await expect(group).toContainText(title)
      await click('管理 ' + title)
      await click('整理对话')
      await expect(input).toHaveValue('体验走查')
      await fits()
      await click('移出分组')
      await click(save)
      await expect(group).toHaveCount(0)
      await expect(modal.getByRole('button', { name: '管理 ' + title })).toBeFocused()
      await fits()
      const row = (await api('space')).sessions.find((s) => s.id === id)
      expect(row.pinned).toBe(false)
      expect(row.turnCount).toBe(0)
      expect(row.agentIds).toEqual(['steward'])
      await command({ type: 'session.archive', id, value: true })
    },
  )
}
