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
    let draft = false,
      online = false,
      unreachable = false,
      claudeOnly = false,
      submissions = 0
    const session = {
      id: 'e1ef117c-ea34-43ae-b9da-75b09aab0a8d',
      title: '项目规划',
      agentIds: ['steward'],
      pinned: false,
      archived: false,
      paused: false,
      updatedAt: Date.now(),
      turnCount: 1,
      queued: 0,
      active: false,
    }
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
      if (path === '/v1/projects/VO/space' && unreachable) return route.fulfill({ status: 503 })
      if (path === '/v1/projects/VO/space')
        return reply({
          agents,
          sessions: draft ? [session] : [],
          engines: claudeOnly ? ['claude'] : online ? ['codex'] : [],
          inputs: [],
        })
      if (path === '/v1/projects/VO/sessions/' + session.id)
        return reply({
          session,
          hasMore: false,
          turns: [
            {
              id: 't',
              seq: 1,
              text: '合成消息',
              author: '本地用户',
              agentId: 'steward',
              status: 'failed',
              answer: '',
              steps: [],
              createdAt: Date.now(),
              updatedAt: Date.now(),
              error: 'sdk_error',
            },
          ],
        })
      if (path === '/v1/projects/VO/commands') {
        if (claudeOnly && request.postDataJSON()?.type === 'agent.create') {
          const { name, role, engine } = request.postDataJSON()
          if (engine !== 'claude' || name !== '架构师') errors.push('unexpected member')
          const id = '1c2fcc97-c4b3-4e31-a846-bcf988c4d14a'
          agents.push({ id, name, role, engine, fixed: false })
          return reply({ id })
        }
        submissions++
        online = false
        return route.fulfill({ status: 412 })
      }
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
      await button('退出 VibeOne').click()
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
      claudeOnly = true
      await page.reload()
      const start = page.locator('.starter').getByRole('button', { name: '新建对话', exact: true })
      const intro = page.getByLabel('起步草稿')
      await intro.fill('仅 Claude 的草稿')
      unreachable = true
      await page.evaluate(() => window.dispatchEvent(new Event('vo:personal:refresh')))
      await expect(start).toBeDisabled()
      await expect(intro).toHaveValue('仅 Claude 的草稿')
      unreachable = false
      await button('重试').click()
      await expect(start).toBeEnabled()
      await start.click()
      const newChat = page.getByRole('dialog', { name: '新建对话' })
      await expect(button('选择已有成员')).toBeFocused()
      await button('选择已有成员').press('Enter')
      await expect(newChat.locator('input:checked')).toHaveCount(1)
      await expect(newChat).toContainText('首位 · Codex')
      await page.keyboard.press('Escape')
      await start.click()
      await expect(newChat.getByLabel('执行引擎')).toHaveValue('claude')
      await expect(button('创建并选择成员')).toBeDisabled()
      await button('架构师').press('Enter')
      await expect(button('创建并选择成员')).toBeEnabled()
      await button('创建并选择成员').press('Enter')
      await expect(newChat).toContainText('首位 · Claude Code')
      await expect(newChat).toContainText('仅 Claude 的草稿')
      await expect(newChat.locator('input:checked')).toHaveCount(1)
      await page.keyboard.press('Escape')
      await start.click()
      await expect(newChat).toContainText('首位 · Claude Code')
      await page.keyboard.press('Escape')
      await expect(intro).toHaveValue('仅 Claude 的草稿')
      assert.equal(submissions, 0)
      claudeOnly = false
      draft = true
      online = true
      await page.reload()
      const composer = page.locator('.box textarea')
      await expect(page.locator('.transcript')).toContainText('官方 Codex')
      await composer.fill('保留这份草稿')
      await expect(button('发送')).toBeEnabled()
      await composer.press('Enter')
      await expect(page.getByText(/智能体连接已变化/)).toBeVisible()
      await expect(button('发送')).toBeDisabled()
      await expect(page.locator('.foot')).toContainText('尚未连接')
      online = true
      await page.evaluate(() => window.dispatchEvent(new Event('vo:personal:refresh')))
      await expect(button('发送')).toBeEnabled({ timeout: 2000 })
      online = false
      await page.evaluate(() => window.dispatchEvent(new Event('vo:personal:refresh')))
      await expect(button('发送')).toBeDisabled({ timeout: 2000 })
      await expect(composer).toHaveValue('保留这份草稿')
      await composer.press('Enter')
      await button('本机智能体').press('Enter')
      assert.equal(submissions, 1)
      assert.deepEqual(await page.evaluate(() => window.events), ['VO'])
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      assert.deepEqual(errors, [])
    } finally {
      await page.close()
    }
  }
}
