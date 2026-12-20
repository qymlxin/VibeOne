import test from 'node:test'
import assert from 'node:assert/strict'
import { readObject } from '../apps/server/kube-client.ts'
import { objectKinds, objectRoute } from '../packages/contracts/kube-objects.ts'
import { bodyFor, targetFor } from './kube-objects-fixture.ts'

const url = 'https://cluster.example:6443'
const token = 'private-token'
const headers = () => ({
  'content-type': 'application/json; charset=utf-8',
  date: new Date().toUTCString(),
})

test('each object read uses one bounded authenticated GET on the configured HTTPS path', async (t) => {
  for (const kind of objectKinds) {
    const target = targetFor(kind)
    const m = t.mock.method(globalThis, 'fetch', async (input: unknown, init: RequestInit) => {
      assert.equal(input, url + objectRoute(target).path)
      assert.equal(init.method, 'GET')
      assert.equal(init.body, undefined)
      assert.equal(init.redirect, 'error')
      assert.equal(init.cache, 'no-store')
      assert.deepEqual(init.headers, {
        authorization: 'Bearer ' + token,
        accept: 'application/json',
        'cache-control': 'no-store',
      })
      assert.ok(init.signal instanceof AbortSignal)
      return Response.json(bodyFor(target), { headers: headers() })
    })
    const result = await readObject(url + '/', target, token)
    assert.equal(m.mock.callCount(), 1)
    assert.equal(result.status, 'healthy')
    assert.doesNotMatch(JSON.stringify(result), /private-|cluster.example/)
    m.mock.restore()
  }
})
test('invalid bindings, paths and token values fail before the first network call', async (t) => {
  const target = targetFor('StatefulSet')
  const m = t.mock.method(globalThis, 'fetch', async () => Response.error())
  for (const bad of [
    url + '/apis',
    url + '?x=1',
    'http://cluster.example',
    'https://user:pass@cluster.example',
  ])
    assert.equal((await readObject(bad, target, token)).status, 'unknown')
  for (const bad of ['', 'bad\nheader', 'x'.repeat(16385)])
    assert.equal((await readObject(url, target, bad)).status, 'unknown')
  for (const name of ['../private', '../exec', '?list', ''])
    assert.equal((await readObject(url, { ...target, name }, token)).status, 'unknown')
  assert.equal(m.mock.callCount(), 0)
})
test('stale, partial, unauthorized, missing and oversized API results stay unknown and private', async (t) => {
  const target = targetFor('StatefulSet')
  const body = JSON.stringify(bodyFor(target))
  const result = (values: Record<string, string> = {}) =>
    new Response(body, { headers: { ...headers(), ...values } })
  const replies = [
    () => result({ age: '10' }),
    () => result({ age: 'n/a' }),
    () => result({ date: 'invalid' }),
    () => result({ date: new Date(Date.now() - 301000).toUTCString() }),
    () => result({ date: new Date(Date.now() + 302000).toUTCString() }),
    () => result({ 'content-type': 'text/html' }),
    () => result({ 'content-range': 'bytes 0-10/100' }),
    () => result({ 'content-length': String(2 * 1024 * 1024 + 1) }),
    () => new Response(body + ' '.repeat(2 * 1024 * 1024), { headers: headers() }),
    () => new Response('private-forbidden', { headers: headers() }),
    () => new Response(body, { headers: { 'content-type': 'application/json' } }),
    () => {
      throw new Error('private-token at ' + url)
    },
    ...[201, 206, 302, 401, 403, 404, 500].map(
      (status) => () => new Response(body, { status, headers: headers() }),
    ),
  ]
  for (const reply of replies) {
    const m = t.mock.method(globalThis, 'fetch', async () => reply())
    const result = await readObject(url, target, token)
    assert.equal(m.mock.callCount(), 1)
    assert.equal(result.status, 'unknown')
    assert.equal(result.kubeObject, undefined)
    assert.doesNotMatch(JSON.stringify(result), /private-|cluster.example/)
    m.mock.restore()
  }
})
