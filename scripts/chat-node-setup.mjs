import { expect } from '@playwright/test'
import { scenario } from './chat-ui-fixture.mjs'

export function verifyNodeSetup(env) {
  return scenario(
    env,
    async ({ api, command, page, login, viewer, button, click, modal, fits }) => {
      const id = await command({
        type: 'session.create',
        title: '独立节点接入',
        agentIds: ['steward'],
      })
      let mode = 'offline',
        other = false
      await page.route('**/v1/projects/VO/space', async (r) => {
        if (mode === 'error') return r.fulfill({ status: 503, body: 'Unavailable' })
        const response = await r.fetch()
        const original = await response.json()
        return r.fulfill({
          response,
          json: { ...original, engines: mode === 'offline' ? [] : ['codex'] },
        })
      })
      page.on('request', (req) => {
        if (new URL(req.url()).origin !== env.origin) other = true
      })
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', {
          value: {
            writeText: async (text) => {
              if (window.copied) throw Error('denied')
              window.copied = text
            },
          },
        })
      })
      await login()
      await page.locator('nav').getByText('独立节点接入', { exact: true }).click()
      const field = page.getByLabel('消息', { exact: true })
      await field.fill('接入前先核对')
      const start = button('接入执行节点')
      await start.press('Enter')
      await expect(modal).toHaveAccessibleName('接入执行节点')
      await expect(modal).toContainText('向运维获取')
      await expect(modal).not.toContainText('node.key')
      await expect(modal).toContainText(env.origin)
      await expect(modal.locator('input,textarea')).toHaveCount(0)
      await expect(modal.locator('pre')).toHaveText(
        'node --experimental-strip-types chat/main.ts --doctor',
      )
      await click('复制检查命令')
      await expect(modal).toContainText('已复制检查命令')
      expect(await page.evaluate(() => window.copied)).toBe(
        'node --experimental-strip-types chat/main.ts --doctor',
      )
      await modal.getByLabel('安装方式').selectOption('repo')
      await expect(modal.locator('pre')).toHaveText(
        'node --experimental-strip-types apps/runner/chat/main.ts --doctor',
      )
      await click('复制检查命令')
      await expect(modal).toContainText('请手动复制')
      await modal.locator('summary').press('Enter')
      await page.setViewportSize({ width: 320, height: 650 })
      await page.emulateMedia({ colorScheme: 'dark' })
      await fits()
      const state = modal.getByRole('region', { name: '执行节点' })
      await expect(state).toContainText('离线')
      mode = 'error'
      await click('刷新节点状态')
      await expect(state).toContainText('未同步')
      mode = 'ready'
      await click('刷新节点状态')
      await expect(state).toContainText('在线')
      await expect(state).toContainText('Codex')
      await page.keyboard.press('Escape')
      await expect(field).toHaveValue('接入前先核对')
      await expect(start).toHaveCount(0)
      await page.setViewportSize({ width: 1280, height: 800 })
      await click('设置')
      await start.click()
      await expect(modal).toHaveAccessibleName('接入执行节点')
      await page.keyboard.press('Escape')
      await login(viewer)
      await click('设置')
      await expect(modal).toContainText('执行节点')
      await expect(start).toHaveCount(0)
      expect(other).toBe(false)
      expect((await api('space')).sessions.find((s) => s.id === id).turnCount).toBe(0)
      await command({ type: 'session.archive', id, value: true })
    },
  )
}
