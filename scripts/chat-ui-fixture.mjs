// Use only in the disposable HTTP harness. No provider or personal state.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium, expect } from '@playwright/test'

export async function scenario({ origin, peer, admin, viewer, node }, example) {
  const browser = await chromium.launch({ channel: process.env.VIBEONE_BROWSER || undefined })
  try {
    const errors = []
    const context = await browser.newContext({
      viewport: { width: 1280, height: 760 },
      reducedMotion: 'reduce',
    })
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    page.on('pageerror', (e) => errors.push(e.message))
    const button = (name) => page.getByRole('button', { name, exact: true })
    const click = (name) => button(name).click()
    const login = async (key = admin) => {
      await page.goto(origin)
      await page.locator('input[name=key]').fill(key)
      await click('连接')
      await page.locator('.work>header').waitFor()
    }
    const api = async (path, body, worker = false) => {
      const result = await fetch(peer + '/v1/' + (worker ? 'nodes' : 'projects') + '/VO/' + path, {
        method: body ? 'POST' : 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(12000),
        headers: {
          Origin: peer,
          Authorization: 'Bearer ' + (worker ? node : admin),
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...(path === 'commands' ? { 'Idempotency-Key': randomUUID() } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      })
      assert.equal(result.status, 200, path + ' ' + (body?.type ?? ''))
      return result.json()
    }
    const command = async (body) => (await api('commands', body)).id
    const agent = async (engine) =>
      (await api('space')).agents.find((a) => a.engine === engine)?.id ??
      (await command({ type: 'agent.create', engine, role: 'Reviewer', name: '验证成员' }))
    const poll = () =>
      api(
        'poll',
        { instance: 'lab', engines: ['codex', 'claude'], inputs: ['jpeg', 'effort'] },
        true,
      )
    const beat = (job, request) => api('heartbeat', { id: job.id, lease: job.lease, request }, true)
    const finish = (job, extra = {}) =>
      api(
        'finish',
        { id: job.id, lease: job.lease, status: 'succeeded', steps: [], answer: 'Done', ...extra },
        true,
      )
    const modal = page.getByRole('dialog')
    const fits = async () => {
      await expect
        .poll(() =>
          page.evaluate(() =>
            [...document.querySelectorAll('html,body,[role=dialog],.work,.compose')].every(
              (el) => el.scrollWidth <= el.clientWidth + 1,
            ),
          ),
        )
        .toBe(true)
    }
    await example({
      api,
      command,
      agent,
      poll,
      beat,
      finish,
      page,
      login,
      viewer,
      button,
      click,
      modal,
      fits,
    })
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
}
