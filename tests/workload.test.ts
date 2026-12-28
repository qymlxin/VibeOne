import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { workloadFixture, sprint } from './workload-fixture.ts'
import { planTasks, sampleDesign } from './fixtures.ts'
import { iterationReport } from '../packages/contracts/iterations.ts'
import { command } from '../packages/contracts/commands.ts'
import type { Head } from '../packages/contracts/views.ts'
import { page, pageQuery } from '../apps/server/views.ts'
import { Plugins } from '../apps/server/plugins.ts'

test('each unfinished task counts once for its actual owner as work proceeds and reopens', (t) => {
  const { report, advance, team, change, ctx } = workloadFixture(t)
  const check = (ready: number, doing: number, waiting: number, planned: number) => {
    const load = iterationReport.parse(JSON.parse(JSON.stringify(report()))).workload!
    assert.equal(load.open, ready + doing + waiting + planned)
    assert.deepEqual(
      [load.ready, load.doing, load.waiting, load.planned, load.held],
      [ready, doing, waiting, planned, 0],
    )
    assert.equal(load.people, load.open ? 1 : 0)
    assert.equal(load.unsplit, 0)
    assert.equal(load.handover, 0)
    assert.equal(load.over, 0)
    if (load.open) {
      const row = team().members[0]!
      assert.equal(row.id, 'developer')
      const mine = page(ctx('developer'), pageQuery.parse({ kind: 'requirement', scope: 'mine' }))
        .items[0] as Head
      assert.equal(mine.assignment?.open, load.open)
      assert.equal(mine.assignment?.ready, ready)
      assert.equal(mine.assignment?.doing ?? 0, doing)
      assert.equal(mine.assignment?.owner, false)
    }
  }
  assert.equal(report().workload?.unsplit, 1)
  advance('design')
  change({ type: 'design.save', value: sampleDesign }, 'developer')
  change({ type: 'task.import', items: planTasks, owner: 'developer' }, 'developer')
  check(0, 0, 0, 2)
  change({ type: 'review.submit' }, 'developer')
  check(0, 0, 0, 2)
  advance('development')
  check(1, 0, 1, 0)
  assert.equal(team().entries[1]?.task?.firstPending, 'T-1')
  change({ type: 'task.move', taskId: 'T-1', status: 'doing' }, 'developer')
  check(0, 1, 1, 0)
  change({ type: 'task.move', taskId: 'T-1', status: 'done', evidence: 'PR #27' }, 'developer')
  check(1, 0, 0, 0)
  change({ type: 'task.move', taskId: 'T-2', status: 'done', evidence: 'PR #28' }, 'developer')
  check(0, 0, 0, 0)
  change({ type: 'review.submit', evidence: 'PR #29' }, 'developer')
  check(0, 0, 0, 0)
  advance('acceptance')
  change(
    { type: 'review.decide', outcome: 'return', reopened: ['T-1'], reason: 'Missing tests' },
    'reviewer',
  )
  check(1, 0, 1, 0)
})

test('task assignment and handover recalculate counts without moving a personal reference', (t) => {
  const { id, advance, post, ref, team, capacity, change, read, report, member } =
    workloadFixture(t)
  advance('development')
  const selected = read()
  post(capacity('developer', 1))
  assert.deepEqual(read(), selected)
  assert.equal(report().workload?.over, 1)
  post(capacity('admin', 0))
  assert.equal(report().workload?.over, 1)
  change({ type: 'task.reassign', taskId: 'T-1', owner: 'admin', reason: 'Rotate' }, 'product')
  assert.equal(report().workload?.over, 1)
  const find = (id: string) => team().members.find((m) => m.id === id)!
  assert.deepEqual([find('developer').open, find('admin').open], [1, 1])
  assert.equal(find('developer').limit, 1)
  assert.equal(find('admin').limit, 0)
  change({ type: 'task.move', taskId: 'T-1', status: 'doing' }, 'admin')
  member('admin').roles = ['viewer']
  member('developer').roles = ['operator']
  const summary = report().workload!
  assert.equal(summary.open, 2)
  assert.equal(summary.handover, 2)
  assert.equal(summary.doing, 1)
  assert.equal(summary.waiting, 1)
  assert.equal(find('developer').eligible, true)
  assert.equal(find('admin').eligible, false)
  assert.throws(() => post(capacity('admin', 3)), /可承担/)
  post(capacity('admin', null))
  assert.equal(find('admin').limit, undefined)
  assert.equal(report().workload?.over, 0)
  member('developer').roles = ['developer']
  post({
    type: 'requirement.handover',
    assignments: [{ ...ref(), taskId: 'T-1', from: 'admin' }],
    owner: 'developer',
    reason: 'Cover team',
  })
  assert.equal(find('admin'), undefined)
  assert.equal(find('developer').open, 2)
  assert.equal(find('developer').doing, 1)
  assert.equal(report().workload?.over, 1)
  assert.equal(report().workload?.handover, 0)
  assert.equal(read().id, id)
})

test('active runs hold startable work, stale a reviewed snapshot and preserve existing limits', (t) => {
  const { ctx, advance, post, ref, runs, project, report, capacity, close, read, member } =
    workloadFixture(t)
  advance('development')
  const before = read()
  const plan = capacity('developer', 1)
  const stale = close()
  const mine = () =>
    (
      page(ctx('developer'), pageQuery.parse({ kind: 'requirement', scope: 'mine' }))
        .items[0] as Head
    ).assignment
  assert.equal(mine()?.ready, 1)
  runs.claim(project, 'local', ['codex'])
  const run = post(
    { type: 'run.queue', ...ref(), role: 'backend', engine: 'codex', taskId: 'T-1' },
    'developer',
  )
  assert.equal(report().workload?.ready, 0)
  assert.equal(report().workload?.waiting, 1)
  assert.equal(report().workload?.held, 1)
  assert.equal(mine()?.ready, 0)
  assert.deepEqual(read(), before)
  assert.throws(() => post(stale), /进展已变化/)
  assert.throws(() => post(plan), /分工已变化/)
  post({ type: 'run.cancel', id: run.id }, 'developer')
  assert.equal(mine()?.ready, 1)
  const latest = close()
  const another = capacity('admin', 2)
  member('developer').roles = ['viewer']
  assert.equal(report().workload?.handover, 2)
  assert.equal(report().workload?.held, 1)
  assert.equal(mine()?.ready, 0)
  assert.throws(() => post(latest), /进展已变化/)
  assert.throws(() => post(another), /分工已变化/)
})

test('role, revision, project, reason and replay checks protect an advisory limit and its audit', (t) => {
  const { plan, capacity, member, config, store, post, current, read, report } = workloadFixture(
    t,
    {
      subscriptions: [
        {
          id: 'ext',
          name: 'Subscriber',
          events: ['iteration'],
          url: 'https://example.org/events',
          signingKey: 'SIGN',
        },
      ],
    },
  )
  const input = capacity('developer', 3)
  for (const patch of [
    { limit: -1 },
    { limit: '2' },
    { limit: 10001 },
    { limit: 0.1 },
    { limit: undefined },
    { owner: '' },
    { stamp: 'unknown' },
    { reason: '  ' },
    { reason: 'x\ny' },
    { reason: 'a\u2028b' },
    { reason: 'x'.repeat(241) },
    { version: 0 },
    { role: 'admin' },
    { project: 'TWO' },
  ])
    assert.equal(command.safeParse({ ...input, ...patch }).success, false)
  assert.equal(command.safeParse({ ...input, limit: 10000 }).success, true)
  for (const role of ['viewer', 'developer', 'reviewer', 'operator'] as const)
    assert.throws(() => post(input, role), /权限/)
  const other = store.atomic(() =>
    store.insert('TWO', 'iteration', { ...sprint, status: 'open', items: [] }),
  )
  assert.throws(() => post({ ...input, id: other.id, version: 1 }), /未找到/)
  for (const owner of ['product', 'viewer', 'unknown'])
    assert.throws(() => post({ ...input, owner }), /可承担/)
  assert.throws(() => post({ ...input, limit: null }), /没有变化/)
  const before = read()
  const version = current().version
  new Plugins(config, store)
  const key = randomUUID()
  const saved = post(input, 'product', key)
  assert.equal(saved.version, version + 1)
  assert.equal(current().version, version + 1)
  assert.deepEqual(current().limits, [{ owner: 'developer', limit: 3 }])
  assert.deepEqual(post(input, 'product', key), saved)
  assert.throws(() => post(input), /已更新/)
  assert.throws(() => post({ ...input, limit: 4 }, 'product', key), /请求编号/)
  assert.throws(() => post(capacity('developer', 3)), /没有变化/)
  member('product').roles = ['viewer']
  assert.throws(() => post(input, 'product', key), /权限/)
  post(capacity('developer', 0), 'admin')
  assert.equal(report().workload?.over, 0)
  post(capacity('developer', null), 'admin')
  assert.deepEqual(current().limits, [])
  assert.deepEqual(read(), before)
  assert.equal(store.get('TWO', 'iteration', other.id).version, 1)
  const audits = store.history('ONE').filter((e) => e.type === 'iteration.capacity')
  assert.equal(audits.length, 3)
  assert.ok(
    audits.every((e) => e.subject === plan.id && !e.requirement && e.note.includes(input.reason)),
  )
  assert.match(audits[0]!.note, /developer · 0 → 未设置/)
  assert.match(audits[1]!.note, /developer · 3 → 0/)
  const pending = store.list('ONE', 'delivery')
  assert.equal(pending.length, 3)
  for (const row of pending) {
    assert.equal(row.event.type, 'iteration.capacity')
    assert.equal(row.event.subject, plan.id)
    assert.equal(row.event.note, '')
  }
  assert.ok(!JSON.stringify(pending).includes('developer'))
  assert.ok(!JSON.stringify(pending).includes(input.reason))
})

test('withdrawal, restoration, movement and delivery do not transfer limits or contribute stale assignments', (t) => {
  const { id, ref, plan, report, post, current, capacity, advance, store, read } =
    workloadFixture(t)
  advance('development')
  const next = post({
    type: 'iteration.create',
    value: { ...sprint, name: 'March', end: '2028-03-15' },
  })
  const revision = () => ({ id: plan.id, version: current().version })
  post(capacity('developer', 1))
  assert.equal(report().workload?.over, 1)
  post({ type: 'requirement.withdraw', ...ref(), iteration: revision(), reason: 'Pause' })
  assert.equal(report().workload?.open, 0)
  assert.equal(report().workload?.over, 0)
  post({ type: 'requirement.restore', ...ref(), reason: 'Resume' })
  assert.equal(report().workload?.open, 0)
  post({ type: 'iteration.add', ...revision(), items: [ref()] })
  assert.equal(report().workload?.over, 1)
  post({ type: 'iteration.move', ...revision(), item: ref(), destination: next, reason: 'Move' })
  assert.equal(report().workload?.over, 0)
  assert.equal(report(next.id).workload?.open, 2)
  assert.equal(report(next.id).workload?.over, 0)
  assert.equal(current(next.id).limits, undefined)
  assert.deepEqual(current().limits, [{ owner: 'developer', limit: 1 }])
  store.atomic(() => store.save('ONE', 'requirement', { ...read(), stage: 'done' }))
  assert.equal(report(next.id).rows[0]?.id, id)
  assert.equal(report(next.id).workload?.open, 0)
  assert.equal(report(next.id).workload?.unsplit, 0)
})

test('closure freezes evidence, target limits remain independent and partial transitions roll back', (t) => {
  const { plan, post, current, capacity, close, advance, report, member, store, change } =
    workloadFixture(t)
  advance('development')
  const next = post({
    type: 'iteration.create',
    value: { ...sprint, name: 'March', end: '2028-03-15' },
  })
  const nextVersion = post(capacity('developer', 3, next.id))
  const stale = close(nextVersion)
  const original = current()
  const limit = capacity('developer', 1)
  const key = randomUUID()
  store.db.exec(
    "CREATE TRIGGER failLimit BEFORE INSERT ON audit WHEN NEW.type='iteration.capacity' BEGIN SELECT RAISE(ABORT,'limit fault'); END",
  )
  assert.throws(() => post(limit, 'product', key), /limit fault/)
  assert.deepEqual(current(), original)
  store.db.exec('DROP TRIGGER failLimit')
  post(limit, 'product', key)
  assert.throws(() => post(stale), /已更新/)
  const decision = close(nextVersion)
  const audit = store.history('ONE')
  const observed = report().workload
  store.db.exec(
    "CREATE TRIGGER failClose BEFORE INSERT ON audit WHEN NEW.type='iteration.close' BEGIN SELECT RAISE(ABORT,'closure fault'); END",
  )
  assert.throws(() => post(decision), /closure fault/)
  assert.equal(current().status, 'open')
  assert.deepEqual(current(next.id).items, [])
  assert.deepEqual(store.history('ONE'), audit)
  assert.equal(store.count('ONE', 'iterationWorkload'), 0)
  store.db.exec('DROP TRIGGER failClose')
  const closure = randomUUID()
  const saved = post(decision, 'product', closure)
  assert.deepEqual(post(decision, 'product', closure), saved)
  assert.equal(store.count('ONE', 'iterationWorkload'), 1)
  const frozen = store.get('ONE', 'iterationWorkload', plan.id)
  assert.equal(frozen.members[0]?.limit, 1)
  assert.equal(frozen.entries.length, 2)
  assert.deepEqual(report().workload, observed)
  assert.equal(report().workload?.over, 1)
  assert.equal(report(next.id).workload?.over, 0)
  assert.equal(report(next.id).workload?.open, 2)
  assert.throws(() => post(capacity('developer', 2)), /已结项/)
  change({ type: 'task.move', taskId: 'T-1', status: 'done', evidence: 'Check' }, 'developer')
  member('developer').name = 'Current name'
  assert.equal(report(next.id).workload?.open, 1)
  assert.deepEqual(report().workload, observed)
  assert.deepEqual(store.get('ONE', 'iterationWorkload', plan.id), frozen)
  member('product').roles = ['viewer']
  assert.throws(() => post(decision, 'product', closure), /权限/)
})
