import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export async function verifyConnection(browser, out, width, height, colorScheme) {
  const page = await browser.newPage({
    viewport: { width, height },
    colorScheme,
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.name))
  page.on('request', (request) => {
    if (!request.url().startsWith('file://')) errors.push('network')
  })
  await page.addInitScript(() => {
    const calls = (window.calls = [])
    window.vibeoneConnection = {
      current: async () => (location.hash ? { mode: 'local' } : null),
      cancel() {
        calls.push('cancel')
      },
      select(value) {
        calls.push(value)
        return new Promise((resolve) => {
          window.reply = (reason) => resolve({ ok: false, reason })
        })
      },
    }
  })
  const url = pathToFileURL(join(out, 'connection.html')).href
  const el = (id) => page.locator('#' + id)
  const focused = (id) => page.waitForFunction((id) => document.activeElement.id === id, id)
  const settle = async (reason) => {
    await page.waitForFunction(() => !!window.reply)
    await page.evaluate((reason) => {
      window.reply(reason)
      window.reply = null
    }, reason)
    await el('connection-error').waitFor()
  }
  const take = async (tag) => {
    assert.ok(
      await page.evaluate(() =>
        [
          document.documentElement,
          document.querySelector('main'),
          document.querySelector('.scroll'),
        ].every((el) => el.scrollWidth <= el.clientWidth),
      ),
    )
    assert.ok(
      await el('connect').evaluate(
        (button) => button.getBoundingClientRect().bottom <= innerHeight,
      ),
    )
    if (process.env.VO_PANEL_IMAGES)
      await page.screenshot({
        path: join(process.env.VO_PANEL_IMAGES, tag + width + colorScheme + '.png'),
      })
  }
  try {
    await page.goto(url)
    await focused('connect')
    assert.equal(await el('address').count(), 0)
    assert.equal(await el('local').getAttribute('aria-pressed'), 'true')
    await take('local')
    await page.keyboard.press('Enter')
    await el('connecting').waitFor()
    await page.keyboard.press('Enter')
    assert.ok(await el('remote').isDisabled())
    await settle('local')
    await focused('connection-error')
    assert.match(await el('connection-error').textContent(), /4331/)
    await el('remote').click()
    await focused('address')
    assert.equal(await el('web').count(), 0)
    await take('remote')
    await el('address').fill('http://example.org')
    await page.keyboard.press('Enter')
    await settle('address')
    await focused('address')
    assert.match(await el('connection-error').textContent(), /HTTPS/)
    await take('invalid')
    await el('address').fill('https://test.example.org')
    await el('connect').click()
    await take('loading')
    await settle('remote')
    await focused('address')
    await el('local').click()
    await el('web').check()
    await take('browser')
    await el('connect').click()
    await settle('web')
    await el('remember').check()
    await focused('keep')
    await el('keep').fill('keep')
    assert.ok(await el('connect').isDisabled())
    await el('keep').fill('KEEP')
    assert.ok(await el('connect').isEnabled())
    await take('keep')
    await page.keyboard.press('Enter')
    await settle('web')
    assert.equal(await el('keep').inputValue(), '')
    await el('remote').click()
    assert.equal(await el('address').inputValue(), '')
    await el('local').click()
    assert.ok(!(await el('web').isChecked()))
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => window.calls.at(-1) === 'cancel')
    assert.deepEqual(await page.evaluate(() => window.calls), [
      { mode: 'local' },
      { mode: 'remote', address: 'http://example.org' },
      { mode: 'remote', address: 'https://test.example.org' },
      { mode: 'web', keep: '' },
      { mode: 'web', keep: 'KEEP' },
      'cancel',
    ])
    await page.goto('about:blank')
    await page.goto(url + '#switch')
    await el('previous').waitFor()
    assert.ok(await el('connect').isDisabled())
    await take('switch')
    await el('remote').click()
    await el('cancel').click()
    assert.deepEqual(await page.evaluate(() => window.calls), ['cancel'])
    assert.deepEqual(errors, [])
    console.log('Connection selector', width, colorScheme, 'passed')
  } finally {
    await page.close()
  }
}
