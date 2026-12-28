import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium, expect } from '@playwright/test'

const root = '/v1/projects/VO/'
const commands = root + 'commands'
const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const desktop = { width: 1150, height: 810 }

// Use only the lab's temporary servers and our own uniquely named fixtures.
// Pause before queueing. The removal operation never calls a model or tool.
export async function verifyRetention({ origin, peer, kind, admin, viewer, node }) {
  async function request(
    path,
    { at = peer, token = admin, body, key = randomUUID(), status = 200, site = true } = {},
  ) {
    const headers = { Authorization: 'Bearer ' + token }
    if (site) headers.Origin = at
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
      headers['Idempotency-Key'] = key
    }
    const response = await fetch(at + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
      redirect: 'error',
    })
    assert.equal(response.status, status, 'Unexpected retention response')
    const data = await response.json()
    if (status !== 200) assert.deepEqual(Object.keys(data).sort(), ['code', 'message'])
    return data
  }
  const command = (body, opts = {}) => request(commands, { ...opts, body })
  const detail = (id, opts) => request(root + 'sessions/' + id, opts)
  async function fixture(label) {
    const title = label + ' ' + randomUUID().slice(0, 8)
    const create = { type: 'session.create', title, agentIds: ['steward'] }
    const createKey = randomUUID()
    const { id } = await command(create, { key: createKey })
    await command({ type: 'session.pause', id, value: true })
    await command({ type: 'turn.send', id, text: '合成文本 ' + title, agentId: 'steward' })
    await command({ type: 'session.clear', id, turnCount: 1 })
    await command({ type: 'session.archive', id, value: true })
    const { session } = await detail(id)
    assert.equal(session.archived, true)
    const review = { type: 'session.delete', id, title, turnCount: 1, updatedAt: session.updatedAt }
    return { id, title, review, create, createKey }
  }
  const first = await fixture('保留早期核对记录')
  const second = await fixture('独立归档演练')
  const { id, title, review } = second
  await command(review, { token: viewer, status: 403 })
  await command(review, { token: node, status: 401 })
  await command(review, { site: false, status: 403 })
  await command({ ...review, title: title + ' ' }, { status: 409 })
  await command({ ...review, turnCount: 0 }, { status: 409 })
  await request('/v1/projects/TEST/commands', { body: review, status: 404 })
  const browser = await chromium.launch({ channel: process.env.VIBEONE_BROWSER || undefined })
  try {
    const failures = []
    const records = []
    async function login(token) {
      const page = await browser.newPage({
        viewport: desktop,
        colorScheme: kind === 'local' ? 'dark' : 'light',
      })
      page.setDefaultTimeout(12000)
      page.on('pageerror', () => failures.push('page error'))
      page.on('request', (r) => {
        if (r.method() !== 'POST' || r.url() !== origin + commands) return
        const body = r.postDataJSON()
        if (body.type === 'session.delete')
          records.push({ body, key: r.headers()['idempotency-key'] })
      })
      await page.goto(origin)
      await page.locator('input[name=key]').fill(token)
      await button(page, '连接').click()
      await page.locator('nav').getByRole('button', { name: /^设置/ }).click()
      await button(page, '已归档对话').click()
      return page
    }
    const observer = await login(viewer)
    await observer.getByLabel('搜索内容').fill(title)
    await expect(observer.getByRole('dialog').getByText(title, { exact: true })).toBeVisible()
    await expect(button(observer, '彻底删除 ' + title)).toHaveCount(0)
    await observer.close()
    const page = await login(admin)
    const confirmation = page.getByRole('dialog', { name: '彻底删除对话', exact: true })
    const field = confirmation.getByRole('textbox', { name: '输入完整对话名称', exact: true })
    const back = button(confirmation, '返回')
    const accept = button(confirmation, '确认彻底删除')
    const open = async (name) => {
      await page.getByLabel('搜索内容').fill(name)
      await button(page, '彻底删除 ' + name).click()
      await expect(back).toBeFocused()
      await expect(field).toHaveValue('')
      await expect(accept).toBeDisabled()
    }
    const fits = async () =>
      assert.ok(
        await confirmation.evaluate(
          (el) =>
            el.scrollWidth <= el.clientWidth + 1 &&
            document.documentElement.scrollWidth <= innerWidth + 1,
        ),
        'Archive review must fit the viewport',
      )
    await open(first.title)
    await fits()
    await field.fill(first.title + ' ')
    await expect(accept).toBeDisabled()
    await field.fill(first.title)
    await expect(accept).toBeEnabled()
    await field.press('Enter')
    await expect(confirmation).toBeVisible()
    await back.click()
    assert.equal(records.length, 0)
    assert.equal((await detail(first.id)).session.archived, true)

    // A restore and re-archive preserve the title and count. Only the
    // reviewed update value distinguishes the two versions.
    await open(first.title)
    await field.fill(first.title)
    for (const value of [false, true])
      await command({ type: 'session.archive', id: first.id, value })
    await accept.click()
    await expect(confirmation.getByRole('alert')).toContainText(/会话已变化|重新核对/)
    assert.equal((await detail(first.id)).session.archived, true)
    await back.click()

    await open(title)
    await page.setViewportSize({ width: 320, height: 640 })
    await field.fill(title)
    await fits()
    // Lose one reply after the Host commits. A deliberate retry must send
    // exactly the same action and receipt, without creating a replacement.
    let committed = false
    await page.route(
      origin + commands,
      async (route) => {
        const result = await route.fetch()
        committed = result.status() === 200
        await route.abort('failed')
      },
      { times: 1 },
    )
    await accept.click()
    await expect(confirmation.getByRole('alert')).toContainText(/回执|重试/)
    assert.ok(committed)
    await fits()
    await accept.click()
    await expect(page.getByText('对话已彻底删除。', { exact: true })).toBeVisible()
    await expect(confirmation).toHaveCount(0)
    assert.equal(records.length, 3)
    assert.deepEqual(records[0].body, first.review)
    assert.deepEqual(records[1].body, review)
    assert.ok(records[1].key)
    assert.deepEqual(records[2], records[1])
    assert.deepEqual(await command(second.create, { key: second.createKey }), { id })
    await detail(id, { status: 404 })
    await detail(id, { at: origin, status: 404 })
    assert.equal((await detail(first.id)).session.archived, true)
    assert.deepEqual(failures, [])
  } finally {
    await browser.close()
  }
}
