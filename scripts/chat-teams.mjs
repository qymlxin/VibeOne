import { expect } from '@playwright/test'
import { scenario } from './chat-ui-fixture.mjs'

export function verifyTeams(env) {
  return scenario(
    env,
    async ({ api, command, page, login, viewer, button, click, modal, fits }) => {
      const solo = await command({
        type: 'session.create',
        title: '团队前的单聊',
        agentIds: ['steward'],
      })
      await login()
      const input = page.getByLabel('消息', { exact: true })
      await input.fill('独立草稿')
      await page.locator('nav').getByRole('button', { name: '新建对话' }).click()
      await click('从团队预设开始')
      await expect(modal.getByLabel('对话名称')).toHaveValue('全栈协同研发群')
      await click('添加成员')
      await expect(button('核对团队')).toBeDisabled()
      await click('移除角色 4')
      await modal.getByLabel('名称 1', { exact: true }).fill('测试模板名')
      await click('研发测试')
      await modal.getByLabel('名称 1', { exact: true }).fill(' 管家 ')
      await expect(button('核对团队')).toBeDisabled()
      await expect(modal).toContainText('已有同名成员')
      await modal.getByLabel('名称 1', { exact: true }).fill('演练开发')
      await modal.getByLabel('名称 2', { exact: true }).fill('演练测试')
      await modal.getByLabel('引擎 2', { exact: true }).selectOption('claude')
      await click('全栈协同')
      await expect(modal.getByLabel('名称 1', { exact: true })).toHaveValue('测试模板名')
      await click('研发测试')
      await click('上移角色 2')
      await expect(modal.getByLabel('名称 1', { exact: true })).toHaveValue('演练测试')
      await page.setViewportSize({ width: 320, height: 615 })
      await fits()
      await click('核对团队')
      await expect(button('返回修改')).toBeFocused()
      await expect(modal).toContainText('演练测试 · Claude Code')
      await fits()
      await page.keyboard.press('Enter')
      await expect(button('核对团队')).toBeVisible()
      await click('核对团队')
      await click('确认创建团队')
      await expect(modal).toHaveCount(0)
      const space = await api('space')
      const team = space.sessions.find((s) => s.title === '研发测试协同群')
      expect(team.turnCount).toBe(0)
      expect(team.agentIds.map((id) => space.agents.find((a) => a.id === id).name)).toEqual([
        '演练测试',
        '演练开发',
      ])
      await expect(input).toHaveValue('')
      await page.setViewportSize({ width: 1280, height: 760 })
      await page.locator('nav').getByText('团队前的单聊', { exact: true }).click()
      await expect(input).toHaveValue('独立草稿')
      await click('管理对话')
      await click('另建独立成员')
      await expect(modal).toContainText('不会带入对话记录')
      const clone = modal.getByLabel('成员名称')
      await expect(clone).toHaveValue('')
      await expect(modal.getByLabel('角色职责')).toHaveValue(
        space.agents.find((a) => a.id === 'steward').role,
      )
      await clone.fill('演练开发')
      await expect(modal.getByRole('button', { name: '创建成员' })).toBeDisabled()
      await clone.fill('单聊演练助手')
      await modal.getByRole('button', { name: '创建成员' }).click()
      await expect(modal).toHaveCount(0)
      await expect(input).toHaveValue('独立草稿')
      const after = await api('space')
      expect(after.agents.length).toBe(space.agents.length + 1)
      expect(after.sessions).toEqual(space.sessions)
      await login(viewer)
      await expect(button('团队预设')).toHaveCount(0)
      for (const id of [team.id, solo]) await command({ type: 'session.archive', id, value: true })
    },
  )
}
