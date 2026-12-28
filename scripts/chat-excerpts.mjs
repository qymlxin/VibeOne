import { expect } from '@playwright/test'
import { scenario } from './chat-ui-fixture.mjs'

export function verifyExcerpts(env) {
  return scenario(
    env,
    async ({ api, command, poll, finish, login, page, modal, button, click, fits }) => {
      const id = await command({
        type: 'session.create',
        title: '分段灰度发布',
        agentIds: ['steward'],
      })
      for (let n = 1; n <= 7; n++) {
        await command({ type: 'turn.send', id, text: '发版计划 ' + n })
        await finish(await poll(), {
          answer: n === 1 ? '保留旧路由\n检查回滚脚本' : '观察第 ' + n + ' 批流量',
        })
      }
      await login()
      await page.locator('nav').getByText('分段灰度发布', { exact: true }).click()
      const field = page.getByLabel('消息', { exact: true })
      await field.fill('第一份草稿')
      const fork = (n) =>
        page.locator('#turn-' + n).getByRole('button', { name: '引用新建', exact: true })
      await fork(1).first().click()
      await expect(modal).toContainText('没有更早')
      await page.keyboard.press('Escape')
      await fork(6).last().click()
      const select = modal.locator('summary').filter({ hasText: '选择更多轮次' })
      await select.press('Enter')
      const rows = modal.locator('.excerpt-picker').getByRole('checkbox')
      await expect(rows).toHaveCount(11)
      await expect(rows.last()).toHaveAccessibleName('第 6 轮 · 提问')
      for (let i = 0; i < 8; i++) await rows.nth(i).check()
      await expect(rows.nth(8)).toBeDisabled()
      await expect(button('创建对话')).toBeDisabled()
      await page.keyboard.press('Escape')
      await expect(field).toHaveValue('第一份草稿')
      await page.setViewportSize({ width: 320, height: 640 })
      await page.emulateMedia({ colorScheme: 'dark' })
      await fork(6).last().click()
      await select.click()
      const insert = button('插入到开头')
      await expect(insert).toBeDisabled()
      await rows.last().press('Space')
      await rows.nth(1).check()
      const editor = modal.getByLabel('核对引用')
      await editor.fill('长'.repeat(10666))
      await expect(insert).toBeDisabled()
      await editor.fill('最后再检查')
      await expect(button('创建对话')).toBeDisabled()
      await fits()
      await insert.press('Enter')
      const value = '> 保留旧路由\n> 检查回滚脚本\n> 发版计划 6\n最后再检查'
      await expect(editor).toHaveValue(value)
      await expect(editor).toBeFocused()
      await expect(insert).toHaveCount(0)
      await modal.getByLabel('对话名称').fill('引用回滚方案')
      await click('创建对话')
      await expect(field).toHaveValue(value)
      await fits()
      await click('回到引用原文')
      await expect(page.locator('#turn-6')).toBeFocused()
      await expect(field).toHaveValue('第一份草稿')
      await click('回到最新')
      await page.getByRole('tab', { name: '引用回滚方案', exact: true }).click()
      await expect(field).toHaveValue(value)
      await click('关闭来源提示')
      await expect(button('回到引用原文')).toHaveCount(0)
      await expect(field).toBeFocused()
      const space = await api('space')
      const created = space.sessions.find((s) => s.title === '引用回滚方案')
      expect(created.turnCount).toBe(0)
      expect(space.sessions.find((s) => s.id === id).turnCount).toBe(7)
      for (const item of [created.id, id])
        await command({ type: 'session.archive', id: item, value: true })
    },
  )
}
