import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defineApp, type AppContext } from '../packages/plugin-sdk/src/app.ts'
import { mountProjectApp } from '../apps/web/chat/project-app.ts'
import type { Host } from '../apps/web/chat/host.ts'

const project = { id: 'VO', name: 'test', role: 'admin' } as const

test('built-in panel exposes one scope, no approval or submit, and revokes access on unload', async () => {
  let services!: AppContext['services'],
    stopped = 0
  const calls: unknown[] = []
  const host: Pick<Host, 'resource' | 'command'> = {
    async resource<T>(...args: unknown[]) {
      calls.push(args)
      return { items: [] } as T
    },
    async command(...args: unknown[]) {
      calls.push(args)
      return 'saved'
    },
  }
  const panel = defineApp((ctx) => {
    services = ctx.services
    ctx.panels.register('space', () => 'ready')
    return () => {
      stopped++
    }
  })
  const start = (s: string) => calls.push(s)
  const app = mountProjectApp(host, project, 'requirements', panel, start)
  assert.equal((await app.ready)({}), 'ready')
  const save = { id: '1', previous: '', value: 'x' }
  const request = services.workbench.request!
  assert.equal(services.composer?.submit, undefined)
  assert.equal(services.desktop, undefined)
  assert.deepEqual(services.workbench.snapshot(), { id: 'VO', name: 'test', writable: true })
  await assert.rejects(services.invokeWorker('execute', {}))
  await assert.rejects(request('records.save', { ...save, project: 'other' }))
  await assert.rejects(request('turn.respond', { allow: true }))
  await request('records.read')
  assert.equal(await request('records.save', save), 'saved')
  const read = calls[0] as unknown[]
  assert.deepEqual(read.slice(0, 3), ['VO', 'records', 'requirements'])
  assert.deepEqual(calls[1], ['VO', { type: 'record.save', collection: 'requirements', ...save }])
  services.composer!.insertText('draft')
  assert.equal(calls[2], 'draft')
  await app.close()
  await app.close()
  assert.equal(stopped, 1)
  assert.ok((read[3] as AbortSignal).aborted)
  await assert.rejects(request('records.read'))
  assert.throws(() => services.composer!.insertText('late'))
  const viewer = mountProjectApp(host, { ...project, role: 'viewer' }, 'requirements', panel, start)
  await viewer.ready
  assert.equal(services.composer, undefined)
  await assert.rejects(services.workbench.request!('records.save', save))
  await viewer.close()
  assert.equal(calls.length, 3)
})

test('a closed or incomplete candidate is cleaned up before it can become interactive', async () => {
  let disposed = 0
  const host = {
    resource: async () => {
      throw Error()
    },
    command: async () => {
      throw Error()
    },
  }
  for (const close of [false, true]) {
    const app = mountProjectApp(
      host,
      project,
      'demo',
      defineApp((ctx) => {
        if (close) ctx.panels.register('space', () => 'invalid')
        return () => {
          disposed++
        }
      }),
      () => {},
    )
    if (close) await app.close()
    await assert.rejects(app.ready)
  }
  assert.equal(disposed, 2)
})
