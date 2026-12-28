import test from 'node:test'
import assert from 'node:assert/strict'
import {
  launchOrigin,
  permitted,
  preferences,
  restrictContents,
  restrictSession,
} from '../policy.mjs'
import { EventEmitter } from 'node:events'

const origin = 'http://127.0.0.1:4320'
test('an explicit canonical Host is required and plaintext stays local', () => {
  for (const url of [
    origin,
    'http://localhost:4318',
    'http://[::1]:4320',
    'https://chat.example.org',
  ])
    assert.equal(launchOrigin(url), url)
  for (const url of [
    undefined,
    '',
    'http://chat.example.org',
    'https://name:token@example.org',
    'file:///tmp/a',
    'data:text/html,x',
    origin + '/',
    ' ' + origin,
    origin + '?token=x',
    origin + '#token',
    origin + '/path',
    'http://127.1',
    'http://localhost.example.org',
  ])
    assert.equal(launchOrigin(url), null)
})
test('only the root and same-origin web resources load', () => {
  const allow = (url, resourceType = 'xhr') => permitted(origin, { url, resourceType })
  assert.ok(allow(origin + '/#/VO', 'mainFrame'))
  assert.ok(allow(origin + '/v1/me'))
  assert.ok(allow(origin + '/assets/main.js', 'script'))
  for (const url of [
    'http://localhost:4320/',
    'https://127.0.0.1:4320',
    'file:///tmp/token',
    'data:text/html,x',
    'blob:' + origin + '/id',
    'http://user@127.0.0.1:4320',
    'javascript:void(0)',
    'invalid',
  ])
    assert.equal(allow(url), false)
  assert.equal(allow(origin + '/v1/me', 'mainFrame'), false)
  assert.equal(allow(origin + '/', 'subFrame'), false)
})
test('the renderer has no native privileges, external navigation or unrestricted downloads', () => {
  assert.equal(preferences.sandbox, true)
  assert.equal(preferences.nodeIntegration, false)
  assert.equal(preferences.contextIsolation, true)
  assert.equal(preferences.webviewTag, false)
  assert.equal(preferences.preload, undefined)
  const callbacks = {}
  const events = new EventEmitter()
  for (const name of [
    'setPermissionCheckHandler',
    'setPermissionRequestHandler',
    'setDevicePermissionHandler',
    'setDisplayMediaRequestHandler',
    'setWindowOpenHandler',
  ])
    events[name] = (fn) => (callbacks[name] = fn)
  events.webRequest = { onBeforeRequest: (fn) => (callbacks.before = fn) }
  restrictSession(events, origin)
  restrictContents(events)
  assert.equal(callbacks.setPermissionCheckHandler(), false)
  assert.equal(callbacks.setDevicePermissionHandler(), false)
  callbacks.setPermissionRequestHandler({}, 'media', (result) => assert.equal(result, false))
  assert.equal(callbacks.setPermissionCheckHandler({}, 'notifications', origin), false)
  callbacks.setPermissionRequestHandler({}, 'notifications', (result) =>
    assert.equal(result, false),
  )
  callbacks.setDisplayMediaRequestHandler({}, (result) => assert.equal(result, null))
  assert.deepEqual(callbacks.setWindowOpenHandler({ url: origin }), { action: 'deny' })
  callbacks.before({ url: 'https://other.example' }, (result) =>
    assert.deepEqual(result, { cancel: true }),
  )
  for (const name of [
    'will-download',
    'will-navigate',
    'will-frame-navigate',
    'will-redirect',
    'will-attach-webview',
    'page-title-updated',
  ]) {
    let blocked = false
    events.emit(name, {
      preventDefault() {
        blocked = true
      },
    })
    assert.ok(blocked)
  }
})
