import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRegistry, moduleLoader } from '../apps/web/shared/registry.ts'
test('the chat WebAssembly ABI contains no planner and fences stale App callbacks', async (t) => {
  const url = new URL(
    '../crates/client-core/target/chat/wasm32-unknown-unknown/release/vibeone_client_core.wasm',
    import.meta.url,
  )
  const body = await readFile(url)
  const module = await WebAssembly.compile(body)
  assert.deepEqual(WebAssembly.Module.imports(module), [])
  assert.deepEqual(
    WebAssembly.Module.exports(module)
      .filter((e) => e.kind === 'function')
      .map((e) => e.name)
      .sort(),
    [
      'plugin_abort',
      'plugin_active',
      'plugin_commit',
      'plugin_disable',
      'plugin_highest',
      'plugin_prepare',
    ],
  )
  const core = moduleLoader(url)
  let loads = 0
  t.mock.method(globalThis, 'fetch', async (input) => {
    assert.equal(input.href, url.href)
    return ++loads === 1 ? new Response(null, { status: 503 }) : new Response(body)
  })
  await assert.rejects(createRegistry(core), /加载失败/)
  const [a, b] = await Promise.all([createRegistry(core), createRegistry(core)])
  assert.equal(loads, 2)
  await t.test('project and instance isolation, monotone attempts and exact publication', () => {
    assert.equal(a.active('main'), 0)
    a.prepare('main', 'app', 1)
    a.prepare('other', 'app', 1)
    assert.throws(() => a.prepare('main', 'app', 2), /正在准备/)
    assert.equal(a.active('main'), 0)
    a.commit('main', 1)
    a.abort('other', 1)
    a.prepare('main', 'app', 2)
    assert.equal(a.active('main'), 1)
    a.abort('main', 2)
    assert.equal(a.active('main'), 1)
    assert.equal(a.highest('main'), 2)
    assert.throws(() => a.prepare('main', 'app', 2), /重复/)
    assert.throws(() => a.prepare('main', 'new', 3), /身份/)
    assert.throws(() => a.commit('main', 2), /失效/)
    assert.equal(a.active('other'), 0)
    assert.equal(b.active('main'), 0)
    assert.equal(b.highest('main'), 0)
  })
  await t.test('stale callbacks, integer coercion and disabled candidates', () => {
    a.prepare('main', 'app', 3)
    a.disable('main', 1)
    assert.throws(() => a.commit('main', 3), /失效/)
    a.prepare('main', 'app', 4)
    for (const n of [0, 4.1, -1, 4 + 2 ** 32, NaN, Infinity])
      assert.throws(() => a.commit('main', n), /代次无效/)
    a.commit('main', 4)
    assert.throws(() => a.disable('main', 1), /代次已变更/)
    assert.equal(a.active('main'), 4)
    assert.throws(() => a.prepare('', 'bad', 1), /标识/)
  })
  b.prepare('brief', 'brief', 1)
  b.commit('brief', 1)
  b.disable('brief', 1)
  assert.equal(b.active('brief'), 0)
})
