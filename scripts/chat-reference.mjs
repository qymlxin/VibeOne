import { expect } from '@playwright/test'
import { scenario } from './chat-ui-fixture.mjs'

export function verifyReference(env) {
  return scenario(
    env,
    async ({ api, command, page, button, click, login, viewer, poll, finish, modal, fits }) => {
      const reference = await command({
        type: 'session.create',
        title: '网关配置评审',
        agentIds: ['steward'],
      })
      for (let seq = 1; seq <= 42; seq++) {
        await command({ type: 'turn.send', id: reference, text: '请求 ' + seq })
        await finish(await poll(), {
          answer: seq === 1 ? '只保留一次回退' : seq === 42 ? '最后一轮讨论' : '答复 ' + seq,
        })
      }
      const main = await command({
        type: 'session.create',
        title: '本周上线计划',
        agentIds: ['steward'],
      })
      await command({ type: 'session.pin', id: main, value: true })
      await login()
      const input = page.getByLabel('消息', { exact: true })
      await input.fill('已确认事项')
      const pane = page.getByRole('region', { name: '对照阅读' })
      const rows = pane.locator('.ref-turn')
      async function show() {
        await click('对照阅读')
        await expect(modal.getByText('本周上线计划', { exact: true })).toHaveCount(0)
        await modal.getByRole('searchbox').fill('网关')
        await modal.getByText('网关配置评审', { exact: true }).click()
        await expect(pane).toBeVisible()
      }
      const details = () => page.locator('aside.right')
      await click('对话详情')
      await expect(details()).toBeVisible()
      const route = '**/sessions/' + reference + '?*'
      await page.route(route, (r) => r.fulfill({ status: 503, body: 'Unavailable' }), { times: 1 })
      await show()
      await expect(pane.getByRole('alert')).toContainText('对照读取失败')
      await click('重试读取')
      await expect(rows).toHaveCount(40)
      await expect(details()).toHaveCount(0)
      await expect(pane.getByRole('textbox')).toHaveCount(0)
      await expect(pane.getByText('最后一轮讨论')).toBeInViewport()
      await fits()
      await click('对照上一页')
      await expect(rows).toHaveCount(2)
      await expect(button('对照上一页')).toBeDisabled()
      await rows.first().getByRole('button', { name: '引用到主草稿' }).last().click()
      await expect(input).toHaveValue('已确认事项\n> 只保留一次回退\n')
      await expect(input).toBeFocused()
      await click('对照下一页')
      await expect(rows).toHaveCount(40)
      await click('最新')
      await expect(button('对照下一页')).toBeDisabled()
      await click('关闭对照')
      await expect(button('对照阅读')).toBeFocused()
      await expect(details()).toBeVisible()
      await click('关闭详情')
      let release,
        hit = false
      const held = new Promise((resolve) => {
        release = resolve
      })
      await page.route(
        route,
        async (r) => {
          hit = true
          await held
          await r.continue().catch(() => {})
        },
        { times: 1 },
      )
      await show()
      try {
        await expect.poll(() => hit).toBe(true)
        await click('关闭对照')
      } finally {
        release()
      }
      await expect(pane).toHaveCount(0)
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.setViewportSize({ width: 320, height: 615 })
      await click('管理对话')
      await show()
      await expect(rows).toHaveCount(40)
      await expect(modal).toContainText('对照 · 只读')
      await fits()
      await rows.last().getByRole('button', { name: '引用到主草稿' }).last().click()
      await expect(pane).toHaveCount(0)
      await expect(input).toHaveValue(/最后一轮讨论/)
      await expect(input).toBeFocused()
      if (viewer) {
        await page.setViewportSize({ width: 1280, height: 760 })
        await login(viewer)
        await show()
        await expect(rows).toHaveCount(40)
        await expect(pane.getByText('引用到主草稿')).toHaveCount(0)
        await click('切换到此对话')
        await expect(pane).toHaveCount(0)
        await expect(page.locator('header .caption')).toHaveText('网关配置评审')
      }
      await page.setViewportSize({ width: 1280, height: 760 })
      await login()
      await show()
      await command({ type: 'session.archive', id: reference, value: true })
      await expect(pane).toHaveCount(0, { timeout: 13000 })
      const index = (await api('space')).sessions
      expect(index.find((s) => s.id === main).turnCount).toBe(0)
      expect(index.find((s) => s.id === reference).turnCount).toBe(42)
      await command({ type: 'session.archive', id: main, value: true })
    },
  )
}
