import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { build } from 'esbuild'

export async function verifyRecords() {
  const compiled = await build({
    entryPoints: ['apps/web/chat/records.ts'],
    bundle: true,
    format: 'iife',
    globalName: 'bridge',
    write: false,
    target: 'es2022',
  })
  const browser = await chromium.launch({ channel: process.env.VIBEONE_BROWSER || undefined })
  try {
    const ctx = await browser.newContext()
    await ctx.route('**/*', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><title>Disposable local record test</title>',
      }),
    )
    const setup = async () => {
      const page = await ctx.newPage()
      await page.goto('http://127.0.0.1:3001')
      await page.addScriptTag({ content: compiled.outputFiles[0].text })
      await page.evaluate(() => {
        window.enabled = true
        window.request = bridge.localRequest(['P', 'me', 'app.name'], () => window.enabled)
      })
      return page
    }
    const [a, b] = await Promise.all([setup(), setup()])
    const get = (p) => p.evaluate(() => window.request('storage.read'))
    const set = (p, expected, value) =>
      p.evaluate(({ expected, value }) => window.request('storage.write', { expected, value }), {
        expected,
        value,
      })
    const empty = { revision: null, value: null }
    assert.deepEqual(await get(a), empty)
    const result = await Promise.allSettled([set(a, null, 'one'), set(b, null, 'two')])
    assert.equal(result.filter((v) => v.status === 'fulfilled').length, 1)
    assert.match(String(result.find((v) => v.status === 'rejected').reason), /其他窗口/)
    const before = await get(a)
    assert.deepEqual(await get(b), before)
    const isolated = await a.evaluate(() =>
      Promise.all(
        [
          ['P', 'another', 'app.name'],
          ['P', 'me', 'app.two'],
          ['Q', 'me', 'app.name'],
        ].map((k) => bridge.localRequest(k, () => true)('storage.read')),
      ),
    )
    assert.deepEqual(isolated, [empty, empty, empty])
    await assert.rejects(set(b, before.revision, '大'.repeat(180000)), /512 KiB/)
    await assert.rejects(
      b.evaluate(() => window.request('storage.read', {})),
      /不支持/,
    )
    await assert.rejects(
      b.evaluate(() => window.request('insights.current')),
      /不支持/,
    )
    await assert.rejects(
      a.evaluate(() => {
        const read = window.request('storage.read')
        window.enabled = false
        return read
      }),
      /停用/,
    )
    await assert.rejects(set(a, before.revision, null), /停用/)
    assert.deepEqual(await get(b), before)
    await assert.rejects(set(b, null, null), /其他窗口/)
    assert.deepEqual(await set(b, before.revision, null), empty)
    assert.deepEqual(await get(b), empty)
    await b.evaluate(() => Object.defineProperty(globalThis, 'indexedDB', { value: null }))
    await assert.rejects(get(b), /本机存储/)
  } finally {
    await browser.close()
  }
}
