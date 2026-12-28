import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { readFileSync } from 'node:fs'
import { AppRuntime } from '../packages/plugin-sdk/src/app.ts'
import app from '../examples/chat-plugins/notify/app.mjs'

const manifest = JSON.parse(
  readFileSync(new URL('../examples/chat-plugins/notify/plugin.json', import.meta.url), 'utf8'),
)
const title = 'VibeOne · 执行已结束'
const idle = { id: 'opaque-session-1', active: false }
const running = { ...idle, active: true }

async function fixture(t) {
  const host = { alerts: [], requests: [], listeners: new Set(), data: null, refresh: 0 }
  const document = Object.assign(new EventTarget(), {
    visibilityState: 'hidden',
    title: 'Original',
  })
  const window = new EventTarget()
  class Notification {
    static permission = 'default'
    static requestPermission() {
      return new Promise((resolve, reject) => host.requests.push({ resolve, reject }))
    }
    constructor(...args) {
      if (host.unavailable) throw new TypeError()
      this.args = args
      host.alerts.push(this)
    }
    close() {
      this.closed = true
    }
  }
  for (const [name, value] of Object.entries({ window, document, Notification })) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value, writable: true })
    host[name] = value
    host.restore ??= []
    host.restore.push(() => {
      if (before) Object.defineProperty(globalThis, name, before)
      else delete globalThis[name]
    })
  }

  const runtime = new AppRuntime()
  const dispose = () => runtime.unload(manifest.id)
  t.after(async () => {
    await dispose()
    host.restore.forEach((f) => f())
  })
  function prepare(generation, definition = app) {
    return runtime.prepare(
      { pluginId: manifest.id, generation, version: manifest.version },
      definition,
      {
        workbench: {
          snapshot: () => host.data,
          subscribe(fn) {
            if (host.reject) throw Error()
            host.listeners.add(fn)
            return () => host.listeners.delete(fn)
          },
        },
        ui: {
          element: (tag, props, ...children) => ({ tag, props, children }),
          refresh: () => host.refresh++,
        },
        invokeWorker: () => assert.fail('No worker access'),
      },
      [
        ...manifest.commands.map(({ id }) => ({ id, kind: 'app.command' })),
        ...manifest.panels.map(({ id }) => ({ id, kind: 'app.panel' })),
      ],
    )
  }
  const registration = await prepare(1)
  runtime.publish(registration)
  const panel = () => runtime.snapshot()[0].panels.get('detail')({})
  const visit = (node) => (node?.tag ? [node, ...node.children.flatMap(visit)] : [])
  return Object.assign(host, {
    runtime,
    dispose,
    prepare,
    run: () => runtime.snapshot()[0].commands.get('run')(),
    state: () => JSON.stringify(panel()),
    button: () => visit(panel()).find((n) => n.tag === 'button'),
    visible: (yes) => {
      document.visibilityState = yes ? 'visible' : 'hidden'
      document.dispatchEvent(new Event('visibilitychange'))
    },
    publish: (...sessions) => {
      host.data = sessions[0] === null ? null : { sessions }
      host.listeners.forEach((fn) => fn())
    },
  })
}

test('only explicit page activation observes a transition, never history or foreground completion', async (t) => {
  const f = await fixture(t)
  f.Notification.permission = 'granted'
  assert.deepEqual(manifest.permissions, ['activity.read'])
  assert.equal(f.listeners.size, 0)
  assert.match(f.state(), /已关闭/)
  f.run()
  assert.match(f.state(), /正在读取/)
  f.publish(idle)
  f.publish(running)
  f.publish()
  f.publish(idle)
  f.visible(true)
  f.publish(running)
  f.publish(idle)
  f.visible(false)
  f.publish(idle)
  assert.equal(f.alerts.length, 0)
  f.publish(running, { id: 'second', active: true })
  f.publish(null)
  f.publish(idle, { id: 'second', active: false })
  f.publish(idle)
  assert.equal(f.alerts.length, 1)
  assert.deepEqual(f.alerts[0].args, [title])
  assert.doesNotMatch(f.state(), /opaque-session|second/)
  f.visible(true)
  assert.equal(f.alerts[0].closed, true)
  f.run()
  assert.equal(f.listeners.size, 0)
  assert.equal(f.requests.length, 0)
})

test('request only on user action, prevent duplicate and stale permission prompts', async (t) => {
  const f = await fixture(t)
  const prompt = f.button()
  assert.deepEqual(prompt.children, ['请求浏览器权限'])
  prompt.props.onClick()
  prompt.props.onClick()
  assert.equal(f.requests.length, 1)
  assert.equal(f.button().props.disabled, true)
  f.Notification.permission = 'denied'
  f.requests[0].resolve('denied')
  await Promise.resolve()
  assert.match(f.state(), /已拒绝/)
  assert.match(f.state(), /已关闭/)
  const refresh = f.button()
  assert.deepEqual(refresh.children, ['刷新权限'])
  f.Notification.permission = 'default'
  refresh.props.onClick()
  assert.equal(f.requests.length, 1)
  f.button().props.onClick()
  f.requests[1].reject(Error())
  await Promise.resolve()
  assert.match(f.state(), /申请失败/)
  f.button().props.onClick()
  f.Notification.permission = 'granted'
  f.requests[2].resolve('granted')
  await Promise.resolve()
  assert.match(f.state(), /已允许/)
  assert.equal(f.listeners.size, 0)
})

test('permission expiry allows a retry and ignores old responses after timeout or unload', async (t) => {
  const f = await fixture(t)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  f.button().props.onClick()
  t.mock.timers.tick(30001)
  assert.match(f.state(), /申请失败/)
  f.button().props.onClick()
  f.requests[0].resolve()
  await Promise.resolve()
  assert.equal(f.button().props.disabled, true)
  await f.dispose()
  const refresh = f.refresh
  f.requests[1].resolve()
  await Promise.resolve()
  assert.equal(f.refresh, refresh)
})

test('blocked, unsupported or revoked notification APIs use a generic title and never overwrite a newer title', async (t) => {
  const f = await fixture(t)
  f.publish(running)
  f.run()
  f.publish(idle)
  assert.equal(f.document.title, title)
  f.visible(true)
  assert.equal(f.document.title, 'Original')
  f.visible(false)
  f.Notification.permission = 'granted'
  f.unavailable = true
  f.publish(running)
  f.publish(idle)
  assert.equal(f.document.title, title)
  f.visible(true)
  f.visible(false)
  f.unavailable = false
  f.publish(running)
  f.publish(idle)
  assert.equal(f.alerts.length, 1)
  f.alerts[0].onerror()
  assert.equal(f.document.title, title)
  f.Notification.permission = 'denied'
  f.window.dispatchEvent(new Event('focus'))
  assert.match(f.state(), /已拒绝/)
  f.publish(running)
  f.publish(idle)
  assert.equal(f.alerts.length, 1)
  assert.equal(f.document.title, title)
  f.document.title = 'A newer title'
  f.visible(true)
  assert.equal(f.document.title, 'A newer title')
  f.visible(false)
  delete globalThis.Notification
  assert.match(f.state(), /不可用/)
  f.publish(running)
  f.publish(idle)
  assert.equal(f.document.title, title)
  f.run()
  assert.equal(f.document.title, 'A newer title')
})

test('a failed upgrade preserves the previous observer, successful replacement and disable release all resources', async (t) => {
  const f = await fixture(t)
  f.reject = true
  assert.throws(f.run, /无法订阅/)
  f.reject = false
  f.run()
  f.publish(running)
  await assert.rejects(
    f.prepare(2, {
      apiVersion: '0.1',
      activate(ctx) {
        app.activate(ctx)
        throw Error('broken')
      },
    }),
  )
  f.publish(idle)
  assert.equal(f.document.title, title)
  assert.equal(getEventListeners(f.window, 'focus').length, 1)
  f.runtime.publish(await f.prepare(3))
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(f.document.title, 'Original')
  assert.match(f.state(), /已关闭/)
  assert.equal(f.listeners.size, 0)
  f.run()
  f.Notification.permission = 'granted'
  f.publish(running)
  f.publish(idle)
  await f.dispose()
  assert.equal(f.alerts[0].closed, true)
  assert.equal(f.listeners.size, 0)
  assert.equal(getEventListeners(f.window, 'focus').length, 0)
  assert.equal(getEventListeners(f.document, 'visibilitychange').length, 0)
})
