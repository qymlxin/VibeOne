import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { chromium, expect } from '@playwright/test'
import { summary } from '../apps/web/chat/summary.ts'
import app from '../examples/chat-plugins/insights/app.mjs'

const path = '/v1/projects/VO/resources/insights/current'
const button = (parent, name) => parent.getByRole('button', { name, exact: true })
const statuses = [
  'queued',
  'running',
  'cancelling',
  'cancelled',
  'failed',
  'interrupted',
  'succeeded',
]

function checkReport(report) {
  assert.deepEqual(summary.parse(report), report, 'Unexpected fields in Host response')
  assert.equal(report.days.length, 30)
  const add = (rows, key) => rows.reduce((n, item) => n + BigInt(item[key]), 0n)
  for (const key of Object.keys(report.total)) {
    assert.equal(add(report.days, key), BigInt(report.last30[key]))
    assert.equal(add(report.days.slice(-7), key), BigInt(report.last7[key]))
    assert.equal(add(Object.values(report.engines), key), BigInt(report.total[key]))
  }
  for (const row of [
    report.total,
    report.last7,
    report.last30,
    ...report.days,
    ...Object.values(report.engines),
  ]) {
    assert.equal(
      statuses.reduce((sum, key) => sum + row[key], 0),
      row.turns,
    )
    assert.ok(row.reported <= row.turns)
  }
  assert.deepEqual(
    summary.parse({
      ...report,
      title: 'sensitive',
      total: { ...report.total, privateId: 'sensitive' },
    }),
    report,
  )
}

// The App needs only the active command capability and a temporary panel.
async function checkApp(report) {
  const calls = []
  let run,
    render,
    params,
    deny = false
  app.activate({
    commands: {
      register: (key, fn) => {
        assert.equal(key, 'run')
        run = fn
      },
    },
    panels: {
      register: (key, fn) => {
        assert.equal(key, 'detail')
        render = fn
      },
    },
    services: {
      ui: {
        element: createElement,
        refresh: () => {},
        openPanel: (key, value) => {
          assert.equal(key, 'detail')
          params = value
        },
      },
      workbench: {
        request: async (...args) => {
          calls.push(args)
          if (deny) throw Error('Unavailable')
          return report
        },
      },
    },
  })
  assert.equal(render({}), null)
  assert.deepEqual(calls, [])
  await run()
  assert.deepEqual(calls, [['insights.current']])
  const html = (value) => renderToStaticMarkup(render({ params: { report: value } }))
  assert.match(html(params.report), /项目诊断/)
  assert.match(html({ ...report, total: { ...report.total, turns: 0 } }), /还没有对话轮次/)
  assert.match(
    html({ ...report, last7: { ...report.last7, reported: 0, input: '0', output: '0' } }),
    /未上报/,
  )
  assert.match(
    html({
      ...report,
      last7: { ...report.last7, reported: 1, input: '9007199254740993', output: '0' },
    }),
    /9,007,199,254,740,993/,
  )
  assert.equal(calls.length, 1)
  deny = true
  params = undefined
  await assert.rejects(run)
  assert.equal(params, undefined)
}

async function verifyHost({ origin, peer, admin, viewer, node }) {
  async function report(at, token, route = path, status = 200) {
    const response = await fetch(at + route, {
      headers: { Origin: at, Authorization: 'Bearer ' + token },
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    })
    assert.equal(response.status, status)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const raw = await response.text()
    assert.ok(Buffer.byteLength(raw) < 16 * 1024)
    for (const key of [admin, viewer, node])
      assert.ok(!raw.includes(key), 'Private value in summary')
    return JSON.parse(raw)
  }
  async function command(data) {
    const response = await fetch(peer + '/v1/projects/VO/commands', {
      method: 'POST',
      headers: {
        Origin: peer,
        Authorization: 'Bearer ' + admin,
        'Content-Type': 'application/json',
        'Idempotency-Key': randomUUID(),
      },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(10000),
    })
    assert.equal(response.status, 200, data.type)
    return (await response.json()).id
  }
  await report(origin, node, path, 401)
  await report(peer, viewer, path.replace('VO', 'TEST'), 403)
  await report(origin, admin, path + '?days=30', 400)
  const initial = await report(origin, viewer)
  checkReport(initial)
  const title = '统计验证 ' + randomUUID()
  const id = await command({ type: 'session.create', title, agentIds: ['steward'] })
  await command({ type: 'session.pause', id, value: true })
  await command({ type: 'turn.send', id, agentId: 'steward', text: title })
  await command({ type: 'session.clear', id, turnCount: 1 })
  await command({ type: 'session.archive', id, value: true })
  const final = await report(origin, admin)
  checkReport(final)
  assert.equal(final.total.turns, initial.total.turns + 1)
  assert.equal(final.total.cancelled, initial.total.cancelled + 1)
  assert.equal(final.total.reported, initial.total.reported)
  assert.equal(final.archived, initial.archived + 1)
  for (const secret of [id, title]) assert.ok(!JSON.stringify(final).includes(secret))
  return final
}

export async function verifyInsights(env) {
  const report = await verifyHost(env)
  await checkApp(report)
  const { origin, kind, admin } = env
  const browser = await chromium.launch({ channel: process.env.VIBEONE_BROWSER || undefined })
  try {
    const desktop = { width: 1140, height: 830 }
    const page = await browser.newPage({
      viewport: desktop,
      colorScheme: kind === 'local' ? 'dark' : 'light',
    })
    page.setDefaultTimeout(12000)
    const panel = page.getByRole('region', { name: '项目用量与诊断' })
    const run = button(page, '查看项目用量')
    const open = () => button(page, '项目插件').click()
    const close = () => page.keyboard.press('Escape')
    const faults = []
    let requests = 0
    page.on('pageerror', () => faults.push('page error'))
    page.on('request', (request) => {
      if (!request.url().includes('/resources/insights/')) return
      requests++
      if (request.method() !== 'GET' || request.url() !== origin + path || request.postData())
        faults.push('unexpected report transport')
    })
    const fits = async () =>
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
        'Insights must fit the viewport',
      )
    await page.goto(origin)
    await page.locator('input[name=key]').fill(admin)
    await button(page, '连接').click()
    await open()
    await button(page, '信任并启用 用量与诊断').click()
    await expect(run).toBeVisible()
    assert.equal(requests, 0)
    const selector = '**' + path
    const release = Promise.withResolvers()
    await page.route(
      selector,
      async (route) => {
        await release.promise
        await route.fulfill({ json: report }).catch(() => {})
      },
      { times: 1 },
    )
    await run.click()
    await expect(button(page, '正在打开…')).toBeDisabled()
    await expect.poll(() => requests).toBe(1)
    await close()
    release.resolve()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await open()
    await expect(run).toBeEnabled()
    await expect(panel).toHaveCount(0)
    await page.route(selector, (route) => route.fulfill({ status: 503, json: {} }), { times: 1 })
    await run.click()
    await expect(page.getByRole('alert')).toContainText(/项目汇总不可用|重试/)
    await expect(panel).toHaveCount(0)
    await run.click()
    await expect(panel).toBeVisible()
    await expect(panel.getByRole('table', { name: '全部历史用量' })).toContainText('Claude Code')
    await fits()
    await button(panel, '近 30 天').focus()
    await page.keyboard.press('Enter')
    await expect(button(panel, '近 30 天')).toHaveAttribute('aria-pressed', 'true')
    await panel.locator('summary').focus()
    await page.keyboard.press('Enter')
    await expect(panel.getByRole('table', { name: '每日明细' }).locator('tbody tr')).toHaveCount(30)
    await page.setViewportSize({ width: 320, height: 660 })
    await fits()
    await button(panel, '近 7 天').click()
    await expect(panel.getByRole('table', { name: '每日明细' }).locator('tbody tr')).toHaveCount(7)
    assert.equal(requests, 3, 'Period changes must reuse a single snapshot')
    await button(page, '返回项目插件').click()
    await expect(run).toBeVisible()
    await page.setViewportSize(desktop)
    const large = '900719925474099300001234567890'
    const synthetic = {
      ...report,
      last7: { ...report.last7, reported: 1, input: large, output: '0' },
    }
    await page.route(selector, (route) => route.fulfill({ json: synthetic }), { times: 1 })
    await run.click()
    await expect(panel).toContainText(BigInt(large).toLocaleString('zh-CN'))
    await page.setViewportSize({ width: 320, height: 660 })
    await fits()
    await close()
    await page.setViewportSize(desktop)
    await open()
    await button(page, '停用 用量与诊断').click()
    await expect(run).toHaveCount(0)
    await expect(button(page, '信任并启用 用量与诊断')).toBeVisible()
    const stored = await page.evaluate(() =>
      JSON.stringify([localStorage, sessionStorage, document.cookie, location.href]),
    )
    assert.ok(!stored.includes(large), 'Summary persisted to client storage')
    assert.equal(requests, 4)
    assert.deepEqual(faults, [])
  } finally {
    await browser.close()
  }
}
