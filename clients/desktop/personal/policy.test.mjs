import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { restrictSession } from '../policy.mjs'

test('only the helper may load a single first-party health document and it has no other network access', () => {
  const session = new EventEmitter()
  for (const name of [
    'setPermissionCheckHandler',
    'setPermissionRequestHandler',
    'setDevicePermissionHandler',
    'setDisplayMediaRequestHandler',
  ])
    session[name] = () => {}
  let check,
    active = true
  const origin = 'http://127.0.0.1:4331'
  session.webRequest = {
    onBeforeRequest(fn) {
      check = fn
    },
  }
  restrictSession(session, origin, { helper: 5, alive: () => active })
  function allowed(webContentsId, url, resourceType = 'mainFrame', method = 'GET') {
    let accepted
    check({ webContentsId, url, resourceType, method }, ({ cancel }) => {
      accepted = !cancel
    })
    return accepted
  }
  const health = origin + '/healthz'
  assert.ok(allowed(5, health))
  assert.equal(allowed(6, health), false)
  assert.ok(allowed(6, origin + '/'))
  assert.ok(allowed(6, origin + '/v1/me', 'xhr'))
  for (const req of [
    [origin + '/'],
    [health + '?x=1'],
    ...['xhr', 'script', 'image', 'subFrame'].map((type) => [health, type]),
    ...['POST', 'PUT', 'DELETE'].map((method) => [health, 'mainFrame', method]),
    [origin + '/v1/me', 'xhr'],
    ['https://example.invalid/healthz'],
  ]) {
    assert.equal(allowed(5, ...req), false)
  }
  active = false
  assert.equal(allowed(5, health), false)
  assert.equal(allowed(6, origin + '/'), false)
  assert.equal(allowed(6, origin + '/v1/me', 'xhr'), false)
})
