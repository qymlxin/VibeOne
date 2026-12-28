import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { chromium, expect } from '@playwright/test'

const button = (parent, name) => parent.getByRole('button', { name, exact: true })

// Generate only paused/cancelled local messages. The script never calls a model.
export async function verifyLookup({ origin, peer, admin, kind }) {
  const desktop = { width: 1150, height: 840 }
  const suffix = randomUUID().slice(0, 8)
  const title = '消息查找 ' + suffix
  const draftTitle = '编辑草稿 ' + suffix
  const term = '查找_%MiXeD' + suffix
  const common = '常规记录' + suffix
  const draft = '保留在最初对话的草稿 ' + suffix
  const message = '首条 <em>' + term + '</em> ' + '末'.repeat(80)
  async function command(data) {
    const response = await fetch(peer + '/v1/projects/VO/commands', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + admin,
        Origin: peer,
        'Content-Type': 'application/json',
        'Idempotency-Key': randomUUID(),
      },
      body: JSON.stringify(data),
    })
    assert.equal(response.status, 200, data.type)
    return (await response.json()).id
  }
  const create = (title) => command({ type: 'session.create', title, agentIds: ['steward'] })
  const historyId = await create(title)
  await command({ type: 'session.pause', id: historyId, value: true })
  for (let i = 1; i <= 54; i++) {
    const text = i === 1 ? message : common + ' · ' + i
    const id = await command({ type: 'turn.send', id: historyId, agentId: 'steward', text })
    await command({ type: 'turn.cancel', id })
  }
  const draftId = await create(draftTitle)
  const browser = await chromium.launch({ channel: process.env.VIBEONE_BROWSER || undefined })
  try {
    const page = await browser.newPage({
      viewport: desktop,
      colorScheme: kind === 'local' ? 'dark' : 'light',
    })
    const faults = []
    const selector = '**/v1/projects/VO/lookup'
    const search = page.getByLabel('搜索内容')
    const panel = page.getByRole('region', { name: '项目历史消息' })
    const hits = panel.locator('.lookup-hit')
    const action = (label) => button(panel, label)
    const composer = page.locator('.box textarea')
    const fits = async () => {
      assert.ok(
        await panel.evaluate((el) => {
          const dialog = el.closest('[role=dialog]')
          return (
            dialog &&
            dialog.scrollWidth <= dialog.clientWidth + 1 &&
            el.scrollWidth <= el.clientWidth + 1 &&
            document.documentElement.scrollWidth <= innerWidth + 1
          )
        }),
        'History results must fit the viewport',
      )
    }
    const requests = []
    page.setDefaultTimeout(12000)
    page.on('pageerror', () => faults.push('page error'))
    page.on('request', (r) => {
      const url = new URL(r.url())
      if (decodeURIComponent(r.url()).includes(suffix)) faults.push('query in URL')
      if (!url.pathname.endsWith('/lookup')) return
      if (
        url.origin !== origin ||
        url.search ||
        r.method() !== 'POST' ||
        r.headers()['idempotency-key'] ||
        r.headers()['content-type'] !== 'application/json'
      )
        faults.push('unexpected search transport')
      requests.push(r.postDataJSON())
    })
    await page.goto(origin)
    await page.locator('input[name=key]').fill(admin)
    await button(page, '连接').click()
    const original = page.locator('.navitem').getByText(draftTitle, { exact: true })
    await original.click()
    await composer.fill(draft)
    await page.keyboard.press('Control+k')
    await search.fill('界'.repeat(81))
    await expect(page.getByRole('dialog')).toContainText('1 到 80 个字符')
    await search.fill(common)
    await expect(action('查找历史消息')).toBeVisible()
    assert.equal(requests.length, 0)

    // Keep sparse history bounded and preserve the checkpoint on retry.
    let calls = 0
    let cursor
    await page.route(selector, async (route) => {
      calls++
      if (route.request().postDataJSON().before !== cursor) faults.push('missed checkpoint')
      if (calls === 9) return route.fulfill({ status: 503, json: {} })
      cursor = randomUUID()
      return route.fulfill({ json: { items: [], scanned: 4096, before: cursor } })
    })
    await action('查找历史消息').click()
    await expect(action('继续查找')).toBeVisible()
    assert.equal(calls, 8)
    await action('继续查找').click()
    await expect(action('重试查找')).toBeVisible()
    await action('重试查找').click()
    await expect(action('继续查找')).toBeVisible()
    assert.equal(calls, 17)
    await page.unroute(selector)
    await search.fill(term.toLowerCase())

    // A cancelled or stale response must never replace a newer query.
    const held = Promise.withResolvers()
    let started = 0
    await page.route(selector, async (route) => {
      started++
      await held.promise
      await route.abort().catch(() => {})
    })
    await action('查找历史消息').click()
    await expect.poll(() => started).toBe(1)
    await action('停止查找').click()
    await expect(panel).toContainText('已停止')
    await action('继续查找').click()
    await expect.poll(() => started).toBe(2)
    await search.fill(common)
    held.resolve()
    await page.unroute(selector)
    await action('查找历史消息').focus()
    await page.keyboard.press('Enter')
    await expect(hits).toHaveCount(20)
    await expect(hits.first()).toBeFocused()
    await expect(hits.first()).toContainText('第 54 轮')
    await fits()
    await action('下一页').click()
    await expect(hits.first()).toContainText('第 34 轮')
    await action('上一页').click()
    await expect(hits.first()).toContainText('第 54 轮')

    await page.setViewportSize({ width: 320, height: 660 })
    await search.fill(term.toLowerCase())
    await action('查找历史消息').click()
    await expect(hits).toHaveCount(1)
    await expect(hits.locator('mark')).toHaveText(term)
    await expect(hits.locator('em')).toHaveCount(0)
    await expect(hits).toContainText('<em>')
    await fits()
    await expect(page.locator('#turn-1')).toHaveCount(0)
    await hits.focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('#turn-1')).toBeFocused()
    await expect(page.locator('#turn-1')).toContainText(term)
    const nav = page.getByLabel('历史定位')
    await expect(nav).toBeVisible()
    await button(nav, '回到最新').click()
    await expect(page.locator('#turn-54')).toBeVisible()
    await expect(nav).toHaveCount(0)
    await page.setViewportSize(desktop)
    await original.click()
    await expect(composer).toHaveValue(draft)
    const stored = await page.evaluate(() =>
      JSON.stringify([localStorage, sessionStorage, document.cookie, location.href]),
    )
    for (const text of [term, term.toLowerCase(), common])
      assert.ok(!stored.includes(text), 'Search text persisted')
    assert.deepEqual(faults, [])
    await command({ type: 'session.clear', id: historyId, turnCount: 54 })
    for (const id of [historyId, draftId])
      await command({ type: 'session.archive', id, value: true })
  } finally {
    await browser.close()
  }
}
