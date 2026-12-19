import test from 'node:test'
import assert from 'node:assert/strict'
import { Runs } from '../apps/server/runs.ts'
import { checkpoint, scenario, testKey } from './fixtures.ts'
import { Problem } from '../apps/server/errors.ts'
import { command } from '../packages/contracts/commands.ts'
import { finish, order } from '../packages/contracts/runner.ts'

test('one live run per requirement, explicit SDK and no implicit completion', (t) => {
  const { store, id, project, ctx, read, change, advance } = scenario(t)
  const queue = new Runs(store)
  advance('development')
  const revision = read().version
  const base = {
    type: 'run.queue',
    id,
    version: revision,
    engine: 'codex',
    role: 'backend',
    taskId: 'T-1',
  } as const
  const start = () => store.atomic(() => queue.command(ctx('developer'), base))
  assert.throws(start, /未连接/)
  queue.claim(project, 'worker', ['claude'])
  assert.throws(start, /未连接/)
  assert.equal(command.safeParse({ ...base, engine: 'other' }).success, false)
  queue.claim(project, 'worker', ['codex'])
  assert.throws(
    () =>
      store.atomic(() =>
        queue.command(ctx('developer'), { ...base, role: 'frontend', taskId: 'T-2' }),
      ),
    /前置/,
  )
  assert.throws(() => store.atomic(() => queue.command(ctx('reviewer'), base)), /权限/)
  const run = start()
  assert.throws(start, /执行/)
  assert.throws(() => change({ type: 'task.move', taskId: 'T-1', status: 'doing' }), /执行/)
  assert.throws(() => queue.claim(project, 'rival', ['codex']), /其他/)
  const job = order.parse(queue.claim(project, 'worker', ['codex']))
  assert.equal(job.id, run.id)
  assert.equal(job.prompt.includes(testKey('RUNNER_KEY')), false)
  assert.equal(queue.claim(project, 'worker', ['codex']), null)
  const lease = { id: job.id, lease: job.lease, steps: [{ tag: 'read' as const, text: 'Read' }] }
  assert.throws(() => queue.heartbeat('TWO', lease), Problem)
  assert.throws(() => queue.heartbeat('ONE', { ...lease, lease: 'other' }), Problem)
  assert.equal(queue.heartbeat('ONE', lease).cancel, false)
  const result = finish.parse({
    ...lease,
    completion: { status: 'succeeded', result: { checkpoint, summary: 'done' } },
  })
  assert.equal(queue.finish(project, result).status, 'succeeded')
  assert.throws(() => queue.finish(project, result), Problem)
  assert.equal(read().version, revision)
  assert.equal(read().tasks[0]?.status, 'todo')
  assert.equal(store.get('ONE', 'run', job.id).result?.summary, 'done')
  assert.equal(store.db.prepare('SELECT 1 FROM run_context').get(), undefined)
})
test('live cancellation wins over a late result and queued cancellation cleans up', (t) => {
  const { store, ctx, project, id } = scenario(t)
  const runs = new Runs(store)
  const poll = () => runs.claim(project, 'solo', ['claude'])
  poll()
  const create = () =>
    store.atomic(() =>
      runs.command(ctx('product'), {
        id,
        version: 1,
        type: 'run.queue',
        role: 'analyst',
        engine: 'claude',
      }),
    )
  const cancel = (run: string) =>
    store.atomic(() => runs.command(ctx('product'), { id: run, type: 'run.cancel' }))
  const first = create()
  assert.throws(
    () => store.atomic(() => runs.command(ctx('viewer'), { type: 'run.cancel', id: first.id })),
    Problem,
  )
  cancel(first.id)
  assert.equal(poll(), null)
  assert.equal(store.get('ONE', 'run', first.id).status, 'cancelled')
  assert.equal(store.db.prepare('SELECT 1 FROM run_context').get(), undefined)
  const next = create()
  const job = poll()!
  const lease = { id: job.id, lease: job.lease, steps: [] }
  assert.throws(
    () =>
      runs.finish(project, {
        ...lease,
        completion: { status: 'succeeded', result: { checkpoint, summary: 'missing brief' } },
      }),
    /无效/,
  )
  cancel(next.id)
  assert.deepEqual(runs.heartbeat('ONE', lease), { cancel: true })
  assert.equal(
    runs.finish(project, {
      ...lease,
      completion: { status: 'succeeded', result: { checkpoint, summary: 'stale' } },
    }).status,
    'cancelled',
  )
  assert.equal(store.get('ONE', 'run', job.id).result, undefined)
})
test('expired work never replays on reconnect', (t) => {
  let time = Date.now()
  const { store, ctx, project, id } = scenario(t, {}, () => new Date(time).toISOString())
  const service = new Runs(store)
  service.claim(project, 'instance', ['codex'])
  const run = store.atomic(() =>
    service.command(ctx(), { id, version: 1, type: 'run.queue', role: 'analyst', engine: 'codex' }),
  )
  const job = service.claim(project, 'instance', ['codex'])!
  time += 46000
  assert.throws(() => service.heartbeat('ONE', { id: job.id, lease: job.lease, steps: [] }), /租约/)
  assert.deepEqual(service.available('ONE'), [])
  assert.equal(new Runs(store).claim(project, 'new', ['codex']), null)
  assert.equal(store.get('ONE', 'run', run.id).status, 'interrupted')
})
