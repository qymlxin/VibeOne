import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { createPlanner, createRegistry } from './core.ts'

// Use the real release module, with its file URL supplied by the build host.
let loads = 0
const url = new URL(
  '../../../crates/client-core/target/wasm32-unknown-unknown/release/vibeone_client_core.wasm',
  import.meta.url,
)
const data = await readFile(url)
assert.deepEqual(WebAssembly.Module.imports(await WebAssembly.compile(data)), [])
test('client module', async (t) => {
  t.mock.method(globalThis, 'fetch', async (u) => {
    assert.equal(u.href, url.href)
    return ++loads === 1 ? new Response(null, { status: 503 }) : new Response(data)
  })
  await assert.rejects(createRegistry(), /加载失败/)
  const [a, b, plan] = await Promise.all([createRegistry(), createRegistry(), createPlanner()])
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
  await t.test('ready work, blockers, cycle detection and reset', () => {
    const child = { id: 'second', status: 'todo', dependencies: ['first'] }
    const parent = { id: 'first', status: 'doing', dependencies: [] }
    assert.equal(plan([parent, child]).waiting, 1)
    assert.equal(plan([parent, child]).doing, 1)
    assert.throws(() => plan([child]), /不存在/)
    assert.throws(() => plan([{ ...parent, dependencies: ['second'] }, child]), /循环/)
    const result = plan([{ ...parent, status: 'done' }, child])
    assert.equal(result.done, 1)
    assert.equal(result.ready, 1)
    assert.deepEqual([...result.canStart], ['second'])
    assert.equal(a.active('main'), 4)
    assert.equal(plan([]).ready, 0)
  })
})
