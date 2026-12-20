import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { Store } from '../apps/server/store.ts'
import { Runs } from '../apps/server/runs.ts'
import { capacity } from '../apps/server/capacity.ts'
import { remaining } from '../packages/contracts/capacity.ts'
import { executeCommand } from '../apps/server/commands.ts'
import { workspace } from '../apps/server/views.ts'
import { createServer } from '../apps/server/server.ts'
import { ChatConnections } from '../apps/server/chat.ts'
import {
  checkpoint,
  fixture,
  scenario,
  sampleBrief,
  sampleDesign,
  sampleScreen,
  testKey,
  planTasks,
} from './fixtures.ts'
import type { WorkOrder, Result } from '../packages/contracts/model.ts'

const policy = { engines: ['codex'], readOnly: true, dailyStarts: 3 }
function limited(t: TestContext) {
  let now = '2026-02-28T23:59:57.000Z'
  const s = scenario(t, { runnerPolicy: policy }, () => now)
  const { store, ctx, id, read, project } = s
  const queue = new Runs(store)
  const poll = () => queue.claim(project, 'only', ['claude', 'codex'])
  poll()
  const issue = (input: object, key = randomUUID()) => executeCommand(ctx(), queue, key, input)
  const reference = () => ({ id, version: read().version, engine: 'codex' })
  const sequence = () => issue({ ...reference(), type: 'run.sequence', track: 'proposal' })
  const cancel = (id: string) => issue({ type: 'run.cancel', id })
  const finish = (job: WorkOrder, result?: Result) =>
    queue.finish(project, {
      id: job.id,
      lease: job.lease,
      steps: [],
      completion: result
        ? { status: 'succeeded', result: { ...result, checkpoint } }
        : { status: 'failed', error: 'sdk_error' },
    })
  const status = () => capacity(store, project)!
  return {
    ...s,
    queue,
    poll,
    issue,
    reference,
    sequence,
    cancel,
    finish,
    status,
    setTime: (time: string) => {
      now = time
    },
  }
}
test('validates project policy, narrows runner availability, and blocks writes and prohibited engines even for admins', (t) => {
  for (const runnerPolicy of [
    { engines: [] },
    { engines: ['codex', 'codex'] },
    { engines: ['custom'] },
    { dailyStarts: 0 },
    { dailyStarts: 1.5 },
    { dailyStarts: 100001 },
    { monthlyStarts: 0 },
    { monthlyStarts: 1.5 },
    { monthlyStarts: 3100001 },
    { tools: ['write'] },
  ])
    assert.throws(() => fixture(t, { runnerPolicy }))
  const { ctx, queue, issue, reference, advance, status } = limited(t)
  const ws = workspace(ctx(), queue, new ChatConnections())
  assert.deepEqual(ws.available, ['codex'])
  assert.equal(ws.integrations.find((i) => i.id === 'claude')?.status, 'restricted')
  assert.deepEqual(ws.capacity, { ...policy, started: 0, reserved: 0, day: '2026-02-28' })
  assert.throws(
    () => issue({ ...reference(), engine: 'claude', role: 'analyst', type: 'run.queue' }),
    /未开放/,
  )
  advance('development')
  assert.throws(
    () => issue({ ...reference(), type: 'run.queue', role: 'backend', taskId: 'T-1' }),
    /只读/,
  )
  assert.throws(
    () => issue({ ...reference(), type: 'run.sequence', track: 'implementation', taskId: 'T-1' }),
    /只读/,
  )
  assert.equal(status().reserved, 0)
  issue({ ...reference(), type: 'run.queue', role: 'reviewer' })
  assert.equal(status().reserved, 1)
})
test('one reservation covers a complete flow without double counting, replay or interference from other projects', (t) => {
  const { advance, project, store, sequence, issue, poll, finish, status, cancel } = limited(t)
  advance('design')
  const first = sequence()
  const another = issue({ type: 'requirement.create', value: sampleBrief, items: [] })
  const next = {
    type: 'run.queue',
    id: another.id,
    version: another.version,
    role: 'analyst',
    engine: 'codex',
  }
  assert.equal(status().reserved, 3)
  assert.equal(remaining(capacity(store, { ...project, id: 'TWO' })!), 3)
  assert.throws(() => issue(next), /仅剩 0/)
  cancel(first.id)
  assert.equal(status().reserved, 0)
  const key = randomUUID(),
    once = issue(next, key)
  assert.deepEqual(issue(next, key), once)
  assert.equal(status().reserved, 1)
  assert.throws(sequence, /需要 3 次/)
  cancel(once.id)
  sequence()
  const designer = poll()!
  assert.equal(status().started, 1)
  assert.equal(status().reserved, 2)
  assert.throws(() => issue(next), /仅剩 0/)
  finish(designer, { summary: 'Screens', design: { ...sampleDesign, screens: [sampleScreen] } })
  assert.equal(remaining(status()), 0)
  const architect = poll()!
  assert.equal(architect.role, 'architect')
  assert.equal(status().reserved, 1)
  finish(architect, { summary: 'Design', design: sampleDesign })
  finish(poll()!, { summary: 'Plan', plan: planTasks })
  assert.deepEqual(status(), { ...policy, day: '2026-02-28', started: 3, reserved: 0 })
  assert.throws(() => issue(next), /仅剩 0/)
  const dir = mkdtempSync(join(tmpdir(), 'vibeone-quota-'))
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  const file = join(dir, 'reopen.sqlite')
  store.db.prepare('VACUUM INTO ?').run(file)
  const db = new Store(file, store.now)
  t.after(() => db.close())
  assert.deepEqual(capacity(db, project), status())
})
test('cancellation, SDK failure, lease expiry and midnight retain real starts and release only unused slots', (t) => {
  const { sequence, advance, status, poll, issue, reference, finish, cancel, setTime, queue } =
    limited(t)
  advance('design')
  sequence()
  const current = poll()!
  cancel(current.id)
  assert.equal(status().reserved, 0)
  finish(current)
  assert.equal(status().started, 1)
  const one = () => issue({ ...reference(), type: 'run.queue', role: 'designer' })
  one()
  finish(poll()!)
  assert.equal(status().started, 2)
  one()
  const midnight = poll()!
  assert.equal(status().started, 3)
  setTime('2026-03-01T00:00:01.000Z')
  assert.equal(status().started, 0)
  finish(midnight)
  sequence()
  poll()
  assert.equal(status().reserved, 2)
  setTime('2026-03-01T00:01:00.000Z')
  queue.sweep()
  assert.deepEqual(status(), { ...policy, started: 1, reserved: 0, day: '2026-03-01' })
})
test('changing authorization stops queued work before prompt disclosure and stops remaining steps', (t) => {
  const { advance, project, store, poll, sequence, finish, status } = limited(t)
  advance('design')
  const queued = sequence()
  project.runnerPolicy!.engines = ['claude']
  assert.equal(poll(), null)
  assert.equal(store.get('ONE', 'run', queued.id).error, 'policy_changed')
  assert.equal(status().started, 0)
  project.runnerPolicy!.engines = ['codex']
  poll()
  sequence()
  project.runnerPolicy!.dailyStarts = 2
  assert.equal(poll(), null)
  assert.equal(status().reserved, 0)
  project.runnerPolicy!.dailyStarts = 3
  sequence()
  const claimed = poll()!
  project.runnerPolicy!.dailyStarts = 1
  finish(claimed, {
    summary: 'Design returned',
    design: { ...sampleDesign, screens: [sampleScreen] },
  })
  assert.match(store.get('ONE', 'run', claimed.id).sequence!.stopped!, /仅剩 0/)
  assert.equal(status().reserved, 0)
  assert.equal(status().started, 1)
  assert.equal(poll(), null)
  assert.equal(store.db.prepare('SELECT count(*) n FROM run_context').get()?.n, 0)
})
test('direct HTTP commands cannot skip policy checks or use a second engine at capacity', async (t) => {
  const { store, config, id } = scenario(t, {
    runnerPolicy: { dailyStarts: 1, engines: ['claude'] },
  })
  const app = await createServer({ store, config, origin: 'https://example.test' })
  t.after(() => app.close())
  const post = (url: string, payload: object, key = 'USER_ADMIN') =>
    app.inject({
      method: 'POST',
      url,
      headers: {
        host: 'example.test',
        authorization: 'Bearer ' + testKey(key),
        'idempotency-key': randomUUID(),
      },
      payload,
    })
  const data = { type: 'run.queue', version: 1, id, role: 'analyst', engine: 'claude' }
  const url = '/api/projects/ONE/commands'
  const poll = () =>
    post('/api/runners/ONE/poll', { instance: 'demo', engines: ['codex', 'claude'] }, 'RUNNER_KEY')
  assert.equal((await poll()).statusCode, 200)
  assert.equal((await post(url, { ...data, engine: 'codex' })).statusCode, 403)
  assert.equal((await post(url, data)).statusCode, 200)
  const job = (await poll()).json()
  assert.equal(job.engine, 'claude')
  const end = await post(
    '/api/runners/ONE/finish',
    {
      id: job.id,
      lease: job.lease,
      steps: [],
      completion: { status: 'failed', error: 'sdk_error' },
    },
    'RUNNER_KEY',
  )
  assert.equal(end.statusCode, 200)
  const over = await post(url, data)
  assert.equal(over.statusCode, 429)
  assert.equal(over.json().code, 'runner_policy')
  assert.equal((await post(url, { ...data, engine: 'codex' })).statusCode, 403)
})
test('a secondary monthly ceiling reserves the full sequence, rechecks claim and rolls over after leap day', (t) => {
  const {
    project,
    advance,
    sequence,
    status,
    poll,
    cancel,
    setTime,
    reference,
    issue,
    finish,
    store,
  } = limited(t)
  const policy = project.runnerPolicy!
  policy.monthlyStarts = 3
  advance('design')
  setTime('2028-02-28T23:59:58.200Z')
  assert.equal(poll(), null)
  const queued = sequence()
  assert.equal(status().monthStarted, 0)
  assert.equal(status().reserved, 3)
  cancel(queued.id)
  sequence()
  const one = poll()!
  finish(one)
  assert.equal(status().monthStarted, 1)
  assert.equal(status().reserved, 0)
  setTime('2028-02-29T00:00:00.000Z')
  assert.equal(status().started, 0)
  assert.equal(status().monthStarted, 1)
  assert.throws(sequence, /本月仅剩 2/)
  const run = () => issue({ ...reference(), type: 'run.queue', role: 'designer' })
  const queued2 = run()
  policy.monthlyStarts = 1
  assert.equal(poll(), null)
  assert.equal(store.get('ONE', 'run', queued2.id).error, 'policy_changed')
  assert.throws(run, /本月仅剩 0/)
  setTime('2028-03-01T00:00:00.000Z')
  assert.equal(poll(), null)
  assert.equal(status().monthStarted, 0)
  run()
  finish(poll()!)
  assert.throws(run, /本月仅剩 0/)
  assert.equal(capacity(store, { ...project, id: 'TWO' })!.monthStarted, 0)
})
test('monthly limits work independently of daily limits through the UTC year boundary', (t) => {
  const { project, status, poll, issue, setTime, finish, reference } = limited(t)
  delete project.runnerPolicy!.dailyStarts
  project.runnerPolicy!.monthlyStarts = 1
  const start = () => issue({ ...reference(), type: 'run.queue', role: 'analyst' })
  setTime('2026-12-01T00:00:00.000Z')
  assert.equal(poll(), null)
  start()
  finish(poll()!)
  setTime('2026-12-31T23:59:59.999Z')
  assert.equal(poll(), null)
  assert.equal(status().started, 0)
  assert.throws(start, /本月仅剩 0/)
  setTime('2027-01-01T00:00:00.000Z')
  start()
  assert.equal(status().reserved, 1)
  assert.equal(status().monthStarted, 0)
})
