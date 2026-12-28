import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { chromium, expect } from '@playwright/test'
import app from '../examples/chat-plugins/diagnostics/app.mjs'

const path = '/v1/projects/VO/resources/insights/current'
const button = (parent, name) => parent.getByRole('button', { name, exact: true })

function expectedReport({ agents, sessions, archived, node, total }) {
  return {
    formatVersion: 1,
    appApiVersion: '0.1',
    schemaVersion: 1,
    agents,
    sessions,
    archived,
    node: {
      online: node.online,
      engines: ['codex', 'claude'].filter((name) => node.engines.includes(name)),
    },
    total: {
      turns: total.turns,
      queued: total.queued,
      running: total.running,
      cancelling: total.cancelling,
      failed: total.failed,
      interrupted: total.interrupted,
      contextErrors: total.contextErrors,
    },
  }
}

async function checkApp() {
  const good = {
    schemaVersion: 1,
    agents: 2,
    sessions: 8,
    archived: 1,
    node: { online: true, engines: ['claude', 'codex'] },
    total: {
      turns: 78,
      queued: 3,
      running: 2,
      cancelling: 1,
      failed: 4,
      interrupted: 5,
      contextErrors: 2,
    },
  }
  const expected = expectedReport(good)
  let run,
    render,
    params,
    dispose,
    calls = 0,
    source = good
  app.activate({
    scope: {
      add: (fn) => {
        dispose = fn
      },
    },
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
        openPanel: (key, value) => {
          assert.equal(key, 'detail')
          params = value
        },
      },
      workbench: {
        request: async (...args) => {
          calls++
          assert.deepEqual(args, ['insights.current'])
          return source
        },
      },
    },
  })
  assert.equal(app.apiVersion, '0.1')
  assert.equal(render({}), null)
  assert.equal(calls, 0)
  // Unrelated data may be added to future summaries. Do not even read it.
  const guarded = structuredClone(good)
  const block = (obj, names) => {
    for (const key of names)
      Object.defineProperty(obj, key, {
        enumerable: true,
        get() {
          throw Error('private value')
        },
      })
  }
  block(guarded, [
    'members',
    'project',
    'path',
    'days',
    'engines',
    'last7',
    'last30',
    'title',
    'url',
    'error',
  ])
  block(guarded.node, ['name', 'key'])
  block(guarded.total, ['input', 'output', 'reported', 'unused'])
  source = guarded
  await run()
  assert.deepEqual(params, { report: expected })
  const html = renderToStaticMarkup(render({ params: { report: guarded } }))
  assert.match(html, /节点在线/)
  assert.match(html, /下载诊断 JSON/)
  assert.equal(calls, 1)
  for (const change of [
    { schemaVersion: 2 },
    { sessions: 0 },
    { agents: -1 },
    { archived: 0.5 },
    { node: { online: 'true', engines: ['codex'] } },
    { node: { online: true, engines: [] } },
    { node: { online: true, engines: ['claude', 'claude'] } },
    { node: { online: true, engines: ['private value'] } },
    { total: null },
    ...[
      { failed: 79 },
      { interrupted: -1 },
      { turns: 8 },
      { contextErrors: 79 },
      { turns: 2 ** 53 },
      { running: 'private value' },
    ].map((values) => ({ total: { ...good.total, ...values } })),
    {
      get node() {
        throw Error('private value')
      },
    },
  ]) {
    source = Object.create(good, Object.getOwnPropertyDescriptors(change))
    params = undefined
    await assert.rejects(run, /^Error: 诊断汇总不可用，请检查权限和 Host 版本后重试。$/)
    assert.equal(params, undefined)
  }
  const late = Promise.withResolvers()
  source = late.promise
  const pending = run()
  const count = calls
  dispose()
  late.resolve(good)
  await pending
  await run()
  assert.equal(calls, count)
  assert.equal(params, undefined)
  assert.equal(render({ params: { report: expected } }), null)
}

export async function verifyDiagnostics({ origin, kind, admin }) {
  await checkApp()
  const browser = await chromium.launch({ channel: process.env.VIBEONE_BROWSER || undefined })
  try {
    const desktop = { width: 1140, height: 830 }
    const page = await browser.newPage({
      viewport: desktop,
      colorScheme: kind === 'local' ? 'dark' : 'light',
      acceptDownloads: true,
    })
    page.setDefaultTimeout(12000)
    const panel = page.getByRole('region', { name: '脱敏诊断预览' })
    const field = panel.getByRole('textbox', { name: '脱敏诊断 JSON' })
    const run = button(page, '预览脱敏诊断')
    const save = button(panel, '下载诊断 JSON')
    const open = () => button(page, '项目插件').click()
    const close = () => page.keyboard.press('Escape')
    const requests = [],
      downloads = [],
      faults = []
    page.on('pageerror', () => faults.push('page error'))
    page.on('download', (item) => downloads.push(item.suggestedFilename()))
    page.on('request', (request) => {
      if (new URL(request.url()).origin !== origin) faults.push('unexpected external request')
      if (!request.url().includes('/resources/insights/')) return
      requests.push(request.method())
      if (request.url() !== origin + path || request.postData())
        faults.push('unexpected diagnostic transport')
    })
    const fits = async () =>
      assert.ok(
        await panel.evaluate((el) => {
          const dialog = el.closest('[role=dialog]')
          return (
            dialog &&
            document.documentElement.scrollWidth <= innerWidth + 1 &&
            [dialog, el, el.querySelector('textarea')].every(
              (e) => e.scrollWidth <= e.clientWidth + 1,
            )
          )
        }),
        'Diagnostics must fit the viewport',
      )
    await page.goto(origin)
    await page.locator('input[name=key]').fill(admin)
    await button(page, '连接').click()
    await open()
    await button(page, '信任并启用 导出脱敏诊断').click()
    await expect(run).toBeEnabled()
    assert.deepEqual(requests, [])
    const selector = '**' + path
    const release = Promise.withResolvers()
    await page.route(
      selector,
      async (route) => {
        await release.promise
        await route.fulfill({ status: 503, json: {} }).catch(() => {})
      },
      { times: 1 },
    )
    await run.click()
    await expect(button(page, '正在打开…')).toBeDisabled()
    await expect.poll(() => requests.length).toBe(1)
    await close()
    release.resolve()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await open()
    await page.route(
      selector,
      (r) => r.fulfill({ status: 503, json: { error: 'private value' } }),
      { times: 1 },
    )
    await run.click()
    await expect(page.getByRole('alert')).toContainText('诊断汇总不可用')
    await expect(page.getByRole('alert')).not.toContainText('private value')
    await expect(panel).toHaveCount(0)
    const ready = page.waitForResponse(origin + path)
    await run.click()
    const summary = await (await ready).json()
    const json = JSON.stringify(expectedReport(summary), null, 2) + '\n'
    await expect(field).toHaveValue(json)
    await expect(field).toHaveJSProperty('readOnly', true)
    await fits()
    await page.setViewportSize({ width: 320, height: 660 })
    await fits()
    await button(panel, '选中全部').focus()
    await page.keyboard.press('Enter')
    await expect(field).toBeFocused()
    assert.ok(
      await field.evaluate((e) => e.selectionStart === 0 && e.selectionEnd === e.value.length),
    )
    await save.evaluate((el) => el.click())
    assert.deepEqual(downloads, [])
    const download = page.waitForEvent('download')
    await save.focus()
    await page.keyboard.press('Enter')
    const item = await download
    const chunks = []
    for await (const chunk of await item.createReadStream()) chunks.push(chunk)
    assert.deepEqual(Buffer.concat(chunks), Buffer.from(json))
    await item.delete()
    await button(page, '返回项目插件').click()
    await expect(field).toHaveCount(0)
    await page.setViewportSize(desktop)
    const large = 9007199254740991
    const synthetic = {
      ...summary,
      sessions: large,
      node: { online: false, engines: [], key: 'private value' },
      project: 'private value',
      total: { ...summary.total, title: 'private value', input: '999999999999999' },
    }
    await page.route(selector, (r) => r.fulfill({ json: synthetic }), { times: 1 })
    await run.click()
    await expect(panel).toContainText('节点离线')
    await expect(field).toHaveValue(JSON.stringify(expectedReport(synthetic), null, 2) + '\n')
    await page.setViewportSize({ width: 320, height: 660 })
    await fits()
    await close()
    await page.setViewportSize(desktop)
    await open()
    await button(page, '停用 导出脱敏诊断').click()
    await expect(run).toHaveCount(0)
    await expect(button(page, '信任并启用 导出脱敏诊断')).toBeVisible()
    const stored = await page.evaluate(() =>
      JSON.stringify([localStorage, sessionStorage, document.cookie, location.href]),
    )
    assert.ok(!stored.includes(String(large)) && !stored.includes('formatVersion'))
    assert.deepEqual(requests, ['GET', 'GET', 'GET', 'GET'])
    assert.deepEqual(downloads, ['vibeone-diagnostics.json'])
    assert.deepEqual(faults, [])
  } finally {
    await browser.close()
  }
}
