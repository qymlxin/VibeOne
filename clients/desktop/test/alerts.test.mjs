import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { localAlerts } from '../tools/alerts.mjs'

function fixture() {
  const alerts = localAlerts()
  const view = alerts.snapshot
  const state = { current: true, approve: true, prompts: [] }
  const act = (name = 'alerts_start', body = {}) =>
    alerts.act(
      name,
      body,
      () => state.current,
      async (info) => {
        state.prompts.push(info)
        return state.approve
      },
    )
  const sample = (running, waiting) =>
    alerts.observe({
      running,
      waiting,
      revision: Date.now(),
      title: 'sensitive-title',
      path: 'sensitive-path',
    })
  const marks = (pending = false, ended = false) =>
    assert.deepEqual(view(), { ready: true, watching: true, pending, ended })
  return { alerts, view, state, act, sample, marks }
}

test('indicators begin with a known sample and never replay or count old events', async () => {
  const { state, view, sample, act, marks } = fixture()
  assert.deepEqual(view(), { ready: false, watching: false, pending: false, ended: false })
  await assert.rejects(act())
  sample(true, true)
  assert.deepEqual(view(), { ready: true, watching: false, pending: false, ended: false })
  state.approve = false
  assert.equal(await act(), false)
  assert.equal(view().watching, false)
  state.approve = true
  assert.equal(await act(), true)
  assert.equal(state.prompts.length, 2)
  assert.ok(!JSON.stringify(state.prompts).includes('sensitive'))
  marks()
  sample(true, true)
  marks()
  sample(true, false)
  sample(true, true)
  marks(true)
  await act('alerts_clear')
  sample(true, true)
  marks()
  sample(false, false)
  marks(false, true)
  sample(true, true)
  marks(true, true)
  sample(true, false)
  marks(false, true)
  await act('alerts_clear')
  sample(true, false)
  marks()
  await act('alerts_stop')
  sample(false, false)
  assert.deepEqual(view(), { ready: true, watching: false, pending: false, ended: false })
})

test('missing or malformed samples never turn a lost signal into an end or a new request', async () => {
  const { sample, act, marks, view, alerts } = fixture()
  sample(true, false)
  await act()
  sample(true, undefined)
  sample(true, true)
  marks()
  sample(true, false)
  sample(true, true)
  marks(true)
  sample(true, 'private')
  marks()
  sample(true, true)
  marks()
  sample(undefined, false)
  assert.deepEqual(view(), { ready: false, watching: false, pending: false, ended: false })
  sample(false, true)
  assert.equal(view().watching, false)
  await act()
  sample(false, true)
  marks()
  alerts.reset()
  assert.equal(view().ready, false)
  for (const running of [null, 'true', 1, {}, [], undefined]) {
    alerts.observe({ running, waiting: true })
    assert.equal(view().ready, false)
    assert.equal(view().watching, false)
  }
})

test('confirmation is current, non-overlapping and tied to the observed connection', async () => {
  const { sample, state, act, alerts, marks, view } = fixture()
  sample(false, false)
  state.current = false
  await assert.rejects(act())
  state.current = true
  for (const body of [{ title: 'untrusted' }, ['text'], null, true, 42, 'name']) {
    await assert.rejects(act('alerts_start', body))
  }
  await assert.rejects(act('notify'))
  assert.deepEqual(state.prompts, [])
  const pending = Promise.withResolvers()
  state.approve = pending.promise
  const start = act()
  await assert.rejects(act())
  sample(true, true)
  pending.resolve(true)
  assert.ok(await start)
  marks()
  sample(true, true)
  marks()
  await act('alerts_stop')
  for (const invalidate of [
    () => alerts.stop(),
    () => alerts.reset(),
    () => sample(undefined),
    () => {
      state.current = false
    },
  ]) {
    sample(true, true)
    const waiting = Promise.withResolvers()
    state.approve = waiting.promise
    const grant = act()
    invalidate()
    sample(false, false)
    waiting.resolve(true)
    assert.equal(await grant, false)
    assert.equal(view().watching, false)
    state.current = true
  }
})

test('one-way preload emits optional booleans only and exposes no alert, reply or permission function', () => {
  const sent = []
  let bridge
  const electron = {
    contextBridge: {
      exposeInMainWorld(name, api) {
        assert.equal(name, 'vibeonePanel')
        bridge = api
      },
    },
    ipcRenderer: {
      send(...args) {
        sent.push(structuredClone(args))
      },
    },
  }
  runInNewContext(readFileSync(new URL('../tools/chat.cjs', import.meta.url), 'utf8'), {
    require(name) {
      assert.equal(name, 'electron')
      return electron
    },
  })
  assert.deepEqual(Object.keys(bridge).sort(), ['clear', 'context', 'toggle'])
  const hint = { user: 'local', project: 'example', session: 'one', revision: 5, dark: true }
  bridge.context({
    ...hint,
    waiting: 'private',
    running: { value: true },
    title: 'private',
    body: 'text',
  })
  bridge.context({ ...hint, running: true, waiting: false, content: 'private' })
  bridge.clear()
  assert.deepEqual(sent, [
    ['vo:hint', hint],
    ['vo:hint', { ...hint, running: true, waiting: false }],
    ['vo:hint', null],
  ])
})
