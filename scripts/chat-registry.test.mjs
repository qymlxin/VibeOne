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
    loads++
    return new Response(body)
  })
  const [personal, shared] = await Promise.all([createRegistry(core), createRegistry(core)])
  assert.equal(loads, 1)
  personal.prepare('brief', 'brief', 1)
  personal.commit('brief', 1)
  personal.prepare('brief', 'brief', 2)
  personal.abort('brief', 2)
  assert.equal(personal.active('brief'), 1)
  assert.equal(shared.active('brief'), 0)
  assert.throws(() => personal.commit('brief', 2))
  personal.disable('brief', 1)
  assert.equal(personal.active('brief'), 0)
})
