import { expect } from '@playwright/test'
import { scenario } from './chat-ui-fixture.mjs'

export function verifyRecovery(env) {
  return scenario(
    env,
    async ({
      api,
      command,
      agent,
      page,
      button,
      click,
      login,
      viewer,
      poll,
      finish,
      modal,
      fits,
    }) => {
      const member = await agent('claude')
      const original = await command({
        type: 'session.create',
        title: '引用原文',
        agentIds: ['steward', member],
      })
      await command({ type: 'turn.send', id: original, agentId: 'steward', text: '请建立回滚步骤' })
      await finish(await poll(), { answer: '逐台重启\n检查日志' })
      await login()
      const input = page.getByLabel('消息', { exact: true })
      await input.fill('原有草稿')
      const turn = page.locator('#turn-1')
      const fork = turn.getByRole('button', { name: '引用新建', exact: true })
      await fork.first().click()
      const preview = modal.getByLabel('核对引用')
      await expect(preview).toHaveValue('> 请建立回滚步骤\n')
      await page.keyboard.press('Escape')
      await expect(input).toHaveValue('原有草稿')
      await page.setViewportSize({ width: 320, height: 615 })
      await page.emulateMedia({ colorScheme: 'dark' })
      await fork.last().click()
      await expect(preview).toHaveValue('> 逐台重启\n> 检查日志\n')
      await preview.fill('  ')
      await expect(button('创建对话')).toBeDisabled()
      await preview.fill('界'.repeat(11000))
      await expect(button('创建对话')).toBeDisabled()
      await preview.fill('> 已核对')
      await modal.getByLabel('对话名称').fill('新建引用核对')
      await fits()
      await click('创建对话')
      await expect(input).toHaveValue('> 已核对')
      const index = (await api('space')).sessions
      const created = index.find((s) => s.title === '新建引用核对')
      expect(created.turnCount).toBe(0)
      await page.getByRole('tab', { name: '引用原文', exact: true }).click()
      await expect(input).toHaveValue('原有草稿')
      await page.setViewportSize({ width: 1280, height: 760 })
      if (viewer) {
        await login(viewer)
        await page.locator('nav').getByText('引用原文', { exact: true }).click()
        await expect(turn).toBeVisible()
        await expect(button('引用新建')).toHaveCount(0)
      }
      for (const id of [created.id, original])
        await command({ type: 'session.archive', id, value: true })
    },
  )
}
