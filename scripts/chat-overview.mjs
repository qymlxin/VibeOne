import { randomUUID } from 'node:crypto'
import { expect } from '@playwright/test'
import { scenario } from './chat-ui-fixture.mjs'

export function verifyOverview(env) {
  return scenario(
    env,
    async ({ command, poll, finish, login, page, button, click, fits, viewer }) => {
      async function other(body) {
        const res = await fetch(env.peer + '/v1/projects/TEST/commands', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + env.admin,
            Origin: env.peer,
            'Idempotency-Key': randomUUID(),
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
        })
        expect(res.status).toBe(200)
        return (await res.json()).id
      }
      const extra = await other({
        type: 'session.create',
        title: '跨项目等待',
        agentIds: ['steward'],
      })
      await other({ type: 'session.pause', id: extra, value: true })
      const sessions = []
      for (let i = 0; i < 26; i++)
        sessions.push(
          await command({ type: 'session.create', title: '动态展示 ' + i, agentIds: ['steward'] }),
        )
      const working = await command({
        type: 'session.create',
        title: '动态执行',
        agentIds: ['steward'],
      })
      await command({ type: 'turn.send', id: working, text: 'private task text' })
      const job = await poll()
      const list = async (key, scope = 'all/0') => {
        const res = await fetch(env.peer + '/v1/me/activity/' + scope, {
          headers: { Authorization: 'Bearer ' + key },
        })
        expect(res.status).toBe(200)
        return res.json()
      }
      const first = await list(env.admin)
      expect(first.counts.active).toBe(1)
      expect(first.counts.waiting).toBe(1)
      expect(first.items).toHaveLength(24)
      expect(first.items[0].id).toBe(working)
      expect(first.items[1].id).toBe(extra)
      expect(Object.keys(first.items[0]).sort()).toEqual([
        'active',
        'id',
        'paused',
        'project',
        'queued',
        'title',
        'updatedAt',
      ])
      expect(JSON.stringify(first)).not.toContain('private task text')
      const restricted = await list(viewer)
      expect(restricted.counts.waiting).toBe(0)
      expect(JSON.stringify(restricted)).not.toContain('跨项目等待')
      let reads = 0,
        fanout = 0
      page.on('request', (r) => {
        const url = new URL(r.url())
        if (url.pathname.startsWith('/v1/me/activity/')) reads++
        if (url.pathname === '/v1/projects/TEST/space') fanout++
      })
      await login()
      const draft = page.getByLabel('消息', { exact: true })
      await draft.fill('保留跨项目草稿')
      await click('首页')
      const main = page.getByRole('main')
      const rows = main.locator('.home .wide')
      await expect(rows).toHaveCount(24)
      expect(reads).toBe(1)
      expect(fanout).toBe(0)
      await expect(rows.first()).toContainText('动态执行')
      await click('下一页')
      await expect(rows).toHaveCount(first.counts.recent + 2 - 24)
      await expect(main).toContainText('第 2 页')
      await click('上一页')
      await expect(rows).toHaveCount(24)
      await button('待处理 1').press('Enter')
      await expect(rows).toHaveCount(1)
      await expect(rows).toContainText('跨项目等待')
      await page.route('**/v1/me/activity/waiting/0', (r) => r.fulfill({ status: 503 }), {
        times: 1,
      })
      await click('刷新动态')
      await expect(main.getByRole('alert')).toContainText('暂时无法同步')
      await click('重试动态')
      await expect(rows).toHaveCount(1)
      expect(fanout).toBe(0)
      await page.setViewportSize({ width: 320, height: 640 })
      await page.emulateMedia({ colorScheme: 'dark' })
      await expect(button('打开导航')).toBeVisible()
      await fits()
      await rows.first().click()
      await expect(button('切换项目，当前 实验空间')).toBeVisible()
      await expect(main.locator('header .caption')).toHaveText('跨项目等待')
      await click('打开导航')
      await click('首页')
      await main.getByText('动态执行', { exact: true }).click()
      await expect(draft).toHaveValue('保留跨项目草稿')
      await finish(job)
      await login(viewer)
      await click('打开导航')
      await click('首页')
      await button('待处理 0').click()
      await expect(main).toContainText('这个分类暂无对话。')
      await expect(main.getByRole('button', { name: '新建对话' })).toHaveCount(0)
      await fits()
      for (const id of [...sessions, working])
        await command({ type: 'session.archive', id, value: true })
      await other({ type: 'session.archive', id: extra, value: true })
    },
  )
}
