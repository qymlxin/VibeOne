import { expect } from '@playwright/test'
import { scenario } from './chat-ui-fixture.mjs'

export function verifyHandoff(env) {
  return scenario(
    env,
    async ({ agent, api, command, poll, finish, login, click, button, page, modal, fits }) => {
      const recipient = await agent('claude')
      const name = (await api('space')).agents.find((a) => a.id === recipient).name
      const id = await command({
        type: 'session.create',
        title: '结构化交接',
        agentIds: ['steward', recipient],
      })
      const answer = (to) =>
        [
          '建议评审',
          '\x60\x60\x60vibeone-handoff',
          JSON.stringify({ to, message: '先验证 <script> 再运行用例。' }),
          '\x60\x60\x60',
        ].join('\n')
      for (const peer of ['unknown', recipient]) {
        await command({ type: 'turn.send', id, text: '查看提交' })
        await finish(await poll(), { answer: answer(peer) })
      }
      await login()
      const draft = page.getByLabel('消息', { exact: true })
      await draft.fill('/handoff')
      await expect(page.getByRole('option', { name: /请求转交建议/ })).toHaveAttribute(
        'aria-selected',
        'true',
      )
      await draft.press('Enter')
      await expect(draft).toHaveValue(/vibeone-handoff/)
      expect(await draft.inputValue()).toContain(recipient)
      await draft.fill('已有草稿')
      await button('转交成员').first().click()
      await expect(button('采用转交建议')).toHaveCount(0)
      await page.keyboard.press('Escape')
      await button('转交成员').last().click()
      const field = modal.getByLabel('交接内容')
      await expect(modal.getByLabel('接收成员')).toBeFocused()
      await field.fill('手工引用')
      await button('采用转交建议').press('Enter')
      await expect(field).toBeFocused()
      await expect(field).toHaveValue('先验证 <script> 再运行用例。')
      await expect(modal.locator('script')).toHaveCount(0)
      await field.fill('只看边界')
      await click('返回手动引用')
      await expect(field).toHaveValue('手工引用')
      await click('采用转交建议')
      await expect(field).toHaveValue('只看边界')
      await page.keyboard.press('Escape')
      await expect(draft).toHaveValue('已有草稿')
      await page.setViewportSize({ width: 320, height: 615 })
      await page.emulateMedia({ colorScheme: 'dark' })
      await button('转交成员').last().click()
      await click('采用转交建议')
      await field.fill('复核后的内容')
      await fits()
      await click('添加到草稿')
      await expect(draft).toBeFocused()
      await expect(draft).toHaveValue('已有草稿\n复核后的内容')
      await expect(button('选择成员，当前 ' + name)).toBeVisible()
      expect((await api('space')).sessions.find((s) => s.id === id).turnCount).toBe(2)
      await command({ type: 'session.archive', id, value: true })
    },
  )
}
