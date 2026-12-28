import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from '../apps/server/server.ts'
import { fixture } from './fixtures.ts'
test('an upgrade revalidates the shell and caches only content-addressed static assets', async (t) => {
  const publicDir = mkdtempSync(join(tmpdir(), 'vo-cache-'))
  t.after(() => rmSync(publicDir, { recursive: true, force: true }))
  const { config, store } = fixture(t)
  const origin = 'https://test.local'
  mkdirSync(join(publicDir, 'assets'))
  const versioned = [
    'assets/index-7J3K16_A.js',
    'assets/operations-c14-x90t.css',
    'assets/vibeone-app-icon-jsvr_CLx.svg',
    'assets/manrope-latin-wght-normal-B6Sd7_ZV.woff2',
  ]
  const fixed = [
    'index.html',
    'assets/index.css',
    'index-12345678.js',
    'assets/config-12345678.json',
    'assets/help-12345678.html',
    'assets/vendor-abc.js',
  ]
  for (const name of [...fixed, ...versioned]) writeFileSync(join(publicDir, name), 'static')
  const app = await createServer({ store, config, publicDir, origin })
  t.after(() => app.close())
  const get = (name: string) => app.inject({ url: '/' + name, headers: { host: 'test.local' } })
  for (const name of ['', ...fixed, ...versioned]) {
    const response = await get(name)
    assert.equal(response.statusCode, 200, name)
    assert.equal(
      response.headers['cache-control'],
      versioned.includes(name) ? 'public, max-age=31536000, immutable' : 'no-cache',
      name,
    )
  }
  const session = await get('api/session')
  assert.equal(session.headers['cache-control'], 'no-store')
  assert.equal(session.headers['x-ratelimit-remaining'], '599')
  assert.equal(
    (await get('index.html')).headers['x-ratelimit-remaining'],
    String(600 - 2 - fixed.length - versioned.length),
  )
  assert.equal((await get('assets/index-9tji7gnx.js')).statusCode, 404)
})
