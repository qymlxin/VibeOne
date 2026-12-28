// Use the real built chat bundle. Requests never leave this browser fixture.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { expect } from '@playwright/test'

export async function verifyPersonal(browser, web) {
  const origin = 'http://127.0.0.1:4331'
  for (const [width, colorScheme, bridge, address] of [
    [1280, 'light', true, origin],
    [393, 'dark', true, origin],
    [768, 'light', false, origin],
    [768, 'dark', true, 'https://service.invalid'],
  ]) {
    const page = await browser.newPage({ viewport: { width, height: 800 }, colorScheme })
    const button = (name) => page.getByRole('button', { name, exact: true })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(5000)
    if (bridge)
      await page.addInitScript(() => {
        window.events = []
        window.vibeonePersonal = {
          open: (id) => window.events.push(id),
          quit: () => window.events.push('exit'),
        }
      })
    let profiles = 0
    const profile = {
      host: 'local',
      personalProjects: true,
      user: { id: 'owner', name: '本地用户' },
      projects: [{ id: 'VO', name: '个人工作区', role: 'admin' }],
    }
    const agents = [{ id: 'steward', name: '管家', role: '项目协调', fixed: true, engine: 'codex' }]
    await page.route('**/*', async (route) => {
      const request = route.request(),
        url = new URL(request.url())
      const path = url.pathname
      if (url.origin !== address) {
        errors.push('network')
        return route.abort()
      }
      if (!path.startsWith('/v1/')) {
        if (path === '/' || /^\/[\w./-]+$/.test(path))
          return route.fulfill({ path: join(web, path === '/' ? 'index.html' : path) })
        return route.abort()
      }
      if ((await request.headerValue('authorization')) !== 'Bearer vo-personal-window')
        errors.push('unexpected authorization')
      const reply = (json) => route.fulfill({ json })
      if (path === '/v1/me') {
        profiles++
        if (profiles === 1) return reply({ ...profile, host: 'server' })
        if (profiles === 2) return reply({ ...profile, user: { id: 'other', name: 'other' } })
        return reply(profile)
      }
      if (path === '/v1/projects/VO/space')
        return reply({ agents, sessions: [], engines: [], inputs: [] })
      errors.push(path)
      return route.abort()
    })
    try {
      await page.goto(address)
      const key = page.locator('input[name=key]')
      if (!bridge || address !== origin) {
        await expect(key).toBeVisible()
        assert.equal(profiles, 0)
        assert.deepEqual(errors, [])
        continue
      }
      const retry = button('重新连接')
      await expect(retry).toBeFocused()
      await expect(key).toHaveCount(0)
      await page.keyboard.press('Enter')
      await expect.poll(() => profiles).toBe(2)
      await expect(retry).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(page.locator('.starter-title')).toContainText('个人工作区')
      assert.equal(profiles, 3)
      await button('本机智能体').press('Enter')
      await expect(button('接入执行节点')).toHaveCount(0)
      if (width < 760) await button('打开导航').click()
      await button('设置').click()
      const sheet = page.getByRole('dialog', { name: '设置' })
      await expect(sheet).toContainText('本机执行状态')
      await expect(button('我的设备')).toHaveCount(0)
      await sheet.getByRole('button', { name: '本机智能体' }).press('Enter')
      await button('退出个人版').click()
      assert.deepEqual(await page.evaluate(() => window.events), ['VO', 'VO', 'exit'])
      await page.keyboard.press('Escape')
      await expect(key).toHaveCount(0)
      assert.equal(
        await page.evaluate(() =>
          [localStorage, sessionStorage].some((s) =>
            JSON.stringify(s).includes('vo-personal-window'),
          ),
        ),
        false,
      )
      assert.deepEqual(errors, [])
    } finally {
      await page.close()
    }
  }
}
