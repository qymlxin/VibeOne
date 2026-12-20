import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { executeCommand } from '../apps/server/commands.ts'
import { incidentSnapshot } from '../apps/server/incident-review.ts'
import { Runs } from '../apps/server/runs.ts'
import { detail } from '../apps/server/views.ts'
import { order } from '../packages/contracts/runner.ts'
import { canEditCode, type Engine, type Permission } from '../packages/contracts/model.ts'
import { checkpoint, scenario } from './fixtures.ts'

function setup(t: TestContext, engine: Engine = 'codex') {
  let now = Date.parse('2026-12-15T00:00:00.000Z')
  const s = scenario(t, { runnerPolicy: { readOnly: true, engines: [engine] } }, () =>
    new Date(now).toISOString(),
  )
  const { store, ctx, project, id, read } = s
  const runs = new Runs(store)
  function act(c: object, who: Permission = 'operator', key: string = randomUUID()) {
    return executeCommand(ctx(who), runs, key, c)
  }
  const { id: event } = act({
    type: 'incident.report',
    title: 'private-host.internal',
    detail: 'private diagnostic',
    severity: 'critical',
    requirement: id,
  })
  const snapshot = () => incidentSnapshot(ctx(), event)
  const ref = () => ({ id: event, version: snapshot().incident.version })
  const progress = () =>
    act({ ...ref(), type: 'incident.log', kind: 'impact', note: 'private field' })
  const resolve = () => act({ ...ref(), type: 'incident.resolve', resolution: 'private recovery' })
  const poll = () => runs.claim(project, 'local-fixture', [engine])
  const queue = () => ({
    type: 'run.queue',
    role: 'sre',
    id,
    version: read().version,
    engine,
    incident: ref(),
    instruction: '核对假设',
  })
  return {
    ...s,
    act,
    runs,
    poll,
    queue,
    event,
    snapshot,
    ref,
    progress,
    resolve,
    advanceTime: (ms: number) => (now += ms),
  }
}
for (const engine of ['codex', 'claude'] as const)
  test(
    'a single ' + engine + ' SRE lease exposes only confirmed timing, severity, origin and state',
    (t) => {
      const {
        act,
        runs,
        poll,
        queue,
        advanceTime,
        advance,
        ctx,
        store,
        project,
        id,
        ref,
        progress,
        resolve,
        snapshot,
        event,
      } = setup(t, engine)
      advance('development')
      assert.equal(poll(), null)
      advanceTime(9000)
      progress()
      act({ ...ref(), type: 'incident.acknowledge' })
      advanceTime(19000)
      resolve()
      act({
        ...ref(),
        type: 'incident.review',
        causeStatus: 'confirmed',
        impact: 'private impact',
        cause: 'private cause',
        recovery: 'private confirmation',
        actions: [],
        noAction: 'private exemption',
      })
      const { id: rid } = act(queue())
      const run = store.get('ONE', 'run', rid)
      assert.equal(run.role, 'sre')
      assert.ok(!canEditCode(run.role))
      assert.equal(run.incident?.id, event)
      assert.equal(run.incident?.version, snapshot().incident.version)
      assert.equal('incident' in detail(ctx(), id).runs[0]!, false)
      const lease = order.parse(poll())
      assert.equal(lease.id, rid)
      assert.equal(lease.engine, engine)
      assert.match(lease.prompt, /核对假设/)
      assert.doesNotMatch(lease.prompt, /private|operator|internal|2026-12-15/)
      assert.ok(!lease.prompt.includes(event))
      const data = JSON.parse(lease.prompt.split('\n').at(-1)!)
      assert.deepEqual(data.incident, {
        origin: 'manual',
        severity: 'critical',
        status: 'resolved',
        updateCount: 1,
        acknowledgedAfterSeconds: 9,
        resolvedAfterSeconds: 28,
      })
      assert.deepEqual(run.incident?.summary, data.incident)
      assert.equal(data.runtime, undefined)
      assert.equal(data.target, undefined)
      const original = snapshot()
      runs.finish(project, {
        id: rid,
        lease: lease.lease,
        steps: [],
        completion: {
          status: 'succeeded',
          result: { summary: 'unverified hypothesis', checkpoint },
        },
      })
      assert.deepEqual(snapshot(), original)
      assert.equal(store.get('ONE', 'run', rid).status, 'succeeded')
    },
  )
test('an unrelated or stale incident cannot supply instructions or enter a second task context', (t) => {
  const { queue, poll, act, progress, advance, ref, store } = setup(t)
  poll()
  assert.throws(() => act(queue()), /当前阶段/)
  advance('development')
  const old = queue()
  progress()
  assert.throws(() => act(old), { statusCode: 409 })
  const request = queue()
  assert.throws(() => act(request, 'developer'), { statusCode: 403 })
  assert.throws(() => act({ ...request, role: 'qa' }), /SRE/)
  assert.throws(() => act({ ...request, runtime: 'a'.repeat(64) }), /SRE/)
  assert.throws(() => act({ ...request, taskId: 'T-1' }), /SRE/)
  assert.throws(() => act({ ...request, incident: { ...ref(), summary: { password: 'bad' } } }))
  assert.throws(() => act({ ...request, type: 'run.sequence', track: 'delivery' }))
  const other = act({ type: 'incident.report', severity: 'info', title: 'Other', detail: 'other' })
  assert.throws(
    () => act({ ...request, incident: { id: other.id, version: other.version } }),
    /未关联/,
  )
  assert.throws(() => act({ ...request, incident: { id: 'missing', version: 1 } }), {
    statusCode: 404,
  })
  assert.equal(store.count('ONE', 'run'), 0)
})
test('the lease clock does not block incident response and any pre-claim change retires the queued prompt', (t) => {
  const { act, advance, runs, poll, queue, store, member, progress, resolve, snapshot, project } =
    setup(t)
  advance('release')
  poll()
  const key = randomUUID(),
    input = queue(),
    saved = act(input, 'operator', key)
  assert.deepEqual(act(input, 'operator', key), saved)
  member('operator').roles = ['viewer']
  assert.throws(() => act(input, 'operator', key), { statusCode: 403 })
  member('operator').roles = ['operator']
  progress()
  assert.equal(poll(), null)
  const row = store.get('ONE', 'run', saved.id)
  assert.equal(row.status, 'interrupted')
  assert.equal(row.error, 'assignment_changed')
  assert.equal(
    store.db.prepare('SELECT prompt FROM run_context WHERE run=?').get(row.id),
    undefined,
  )
  const next = act(queue())
  const started = order.parse(poll())
  resolve()
  const before = snapshot()
  runs.finish(project, {
    id: started.id,
    lease: started.lease,
    steps: [],
    completion: { status: 'succeeded', result: { summary: 'stale advice', checkpoint } },
  })
  assert.deepEqual(before, snapshot())
  assert.equal(before.incident.status, 'resolved')
  const finished = store.get('ONE', 'run', next.id)
  assert.notEqual(finished.incident?.version, before.incident.version)
  assert.equal(finished.incident?.summary.status, 'open')
})
