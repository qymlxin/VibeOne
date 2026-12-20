import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { AppRuntime, defineApp, type AppContext } from '../packages/plugin-sdk/src/app.ts'
import type { Disposer } from '../packages/plugin-sdk/src/scope.ts'

const identity = { pluginId: 'demo', generation: 1, version: '1' }
const declarations = [{ id: 'panel', kind: 'app.panel' }]
const services = {
  workbench: { snapshot: () => null, subscribe: () => () => {} },
  invokeWorker: async () => null,
}

function pending<T>() {
  let resolve!: (value: T) => void
  let reject!: (cause: unknown) => void
  const promise = new Promise<T>((accept, fail) => {
    resolve = accept
    reject = fail
  })
  return { promise, resolve, reject }
}

test('timeout closes registrations and releases resources without waiting for activation', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const errors: unknown[] = []
  const runtime = new AppRuntime((e) => errors.push(e))
  const previous = await runtime.prepare(
    identity,
    defineApp(() => {}),
    services,
    [],
  )
  runtime.publish(previous)
  const activation = pending<Disposer>()
  const cleanup = pending<void>()
  const calls: string[] = []
  let context!: AppContext
  const task = runtime.prepare(
    { ...identity, generation: 2 },
    defineApp((ctx) => {
      context = ctx
      ctx.scope.add(() => {
        calls.push('slow')
        return cleanup.promise
      })
      ctx.services.workbench.subscribe(() => {})
      return activation.promise
    }),
    {
      ...services,
      workbench: {
        snapshot: () => null,
        subscribe: () => {
          calls.push('subscribe')
          return () => {
            calls.push('unsubscribe')
          }
        },
      },
    },
    declarations,
    {},
    100,
  )
  const expired = assert.rejects(task, /activation timed out/)
  t.mock.timers.tick(99)
  assert.deepEqual(calls, ['subscribe'])
  t.mock.timers.tick(1)
  assert.throws(() => context.panels.register('panel', () => null), /closed/)
  assert.throws(() => context.hooks.on('select', () => {}), /Invalid hook/)
  assert.throws(() => context.services.workbench.subscribe(() => {}), /disposed/)
  assert.throws(() => context.scope.add(() => {}), /disposed/)
  await expired
  await setImmediate()
  assert.deepEqual(calls, ['subscribe', 'unsubscribe', 'slow'])
  assert.equal(runtime.snapshot()[0], previous)
  const late = Error('late cleanup')
  activation.resolve(async () => {
    calls.push('late')
    throw late
  })
  await setImmediate()
  assert.deepEqual(calls, ['subscribe', 'unsubscribe', 'slow', 'late'])
  assert.deepEqual(errors, [late])
  cleanup.resolve()
  await context.scope.dispose()
  assert.deepEqual(calls, ['subscribe', 'unsubscribe', 'slow', 'late'])
  assert.equal(runtime.snapshot()[0], previous)
  await runtime.unload(identity.pluginId)
})

test('an activation failure with stalled cleanup still respects the deadline', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const cleanup = pending<void>()
  const errors: unknown[] = []
  const runtime = new AppRuntime((e) => errors.push(e))
  let context!: AppContext
  const failed = runtime.prepare(
    identity,
    defineApp((ctx) => {
      context = ctx
      ctx.scope.add(() => cleanup.promise)
      throw Error('failed to activate')
    }),
    services,
    declarations,
    {},
    15,
  )
  assert.throws(() => context.panels.register('panel', () => null), /closed/)
  const expired = assert.rejects(failed, /activation timed out/)
  t.mock.timers.tick(15)
  await expired
  cleanup.reject(Error('cleanup failed'))
  await setImmediate()
  assert.equal(errors.length, 1)
  assert.ok(errors[0] instanceof AggregateError)
})

test('late activation rejection is handled even when the reporter rejects', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const activation = pending<void>()
  const errors: unknown[] = []
  const runtime = new AppRuntime(async (error) => {
    errors.push(error)
    throw Error('reporting failed')
  })
  const expired = assert.rejects(
    runtime.prepare(
      identity,
      defineApp(() => activation.promise),
      services,
      [],
      {},
      25,
    ),
    /activation timed out/,
  )
  t.mock.timers.tick(25)
  await expired
  const failure = Error('late activation')
  activation.reject(failure)
  await setImmediate()
  assert.deepEqual(errors, [failure])
  assert.equal(runtime.snapshot().length, 0)
})

test('successful preparation cancels its timer and reports cleanup failures on unload', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const errors: unknown[] = []
  const runtime = new AppRuntime((error) => {
    errors.push(error)
    throw Error('reporting failed')
  })
  const first = await runtime.prepare(
    identity,
    defineApp(async (ctx) => {
      ctx.panels.register('panel', () => ctx.config.enabled)
      return () => {
        throw Error('unload failed')
      }
    }),
    services,
    declarations,
    { enabled: true },
    10,
  )
  runtime.publish(first)
  t.mock.timers.tick(10)
  await setImmediate()
  assert.equal(first.panels.get('panel')!({}), true)
  assert.equal(errors.length, 0)
  await runtime.unload(identity.pluginId)
  assert.equal(errors.length, 1)
  assert.ok(errors[0] instanceof AggregateError)
})

test('invalid deadlines fail before activation and omitted deadlines preserve legacy behavior', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const runtime = new AppRuntime()
  const result = pending<void>()
  let started = 0
  const app = defineApp(() => {
    started++
    return result.promise
  })
  for (const ms of [0, -1, 1.2, NaN, Infinity, 0x8000_0000]) {
    await assert.rejects(runtime.prepare(identity, app, services, [], {}, ms), RangeError)
  }
  assert.equal(started, 0)
  const task = runtime.prepare(identity, app, services, [])
  t.mock.timers.tick(60_000)
  result.resolve()
  const candidate = await task
  assert.equal(started, 1)
  await candidate.scope.dispose()
})
