import { expect } from '@playwright/test'
import { scenario } from './chat-ui-fixture.mjs'

export function verifyStartup(env) {
  return scenario(
    env,
    async ({ page, button, click, fits, modal, command, login, poll, finish }) => {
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

      const other = await command({
        type: 'session.create',
        title: '参阅计划',
        agentIds: ['steward'],
      })
      const sid = await command({
        type: 'session.create',
        title: '加载验证',
        agentIds: ['steward'],
      })
      await command({ type: 'turn.send', id: sid, text: '检查显示' })
      const answer = '<script>untrusted()</script>\n**纯文字**'
      await finish(await poll(), { answer })
      await page.route(/\/assets\/(answer|reference|queue|teams)-[\w-]+\.js$/, (r) =>
        r.fulfill({ status: 503, body: 'missing' }),
      )
      await page.setViewportSize({ width: 1280, height: 760 })
      await login()
      await expect(page.locator('article')).toContainText('排版暂时不可用')
      await expect(page.locator('article .plain-reply')).toHaveText(answer)
      const draft = page.getByLabel('消息', { exact: true })
      await draft.fill('未提交的草稿')
      await click('查看执行队列')
      await expect(modal).toContainText('暂时无法加载')
      await page.keyboard.press('Escape')
      await click('对照阅读')
      await modal.getByText('参阅计划', { exact: true }).click()
      await expect(modal).toContainText('暂时无法加载')
      await click('关闭对照')
      await expect(draft).toHaveValue('未提交的草稿')
      await click('团队预设')
      await expect(modal).toContainText('暂时无法加载')
      await page.keyboard.press('Escape')
      await expect(draft).toHaveValue('未提交的草稿')
      await click('对话详情')
      await expect(page.locator('aside.right')).toContainText('消息导航')
      for (const id of [sid, other]) await command({ type: 'session.archive', id, value: true })
    },
  )
}
