import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { executeCommand } from '../apps/server/commands.ts'
import { Runs } from '../apps/server/runs.ts'
import { Store } from '../apps/server/store.ts'
import { Plugins } from '../apps/server/plugins.ts'
import { activeIteration, iterationDetails, availableWork } from '../apps/server/iteration-views.ts'
import { detail } from '../apps/server/views.ts'
import { notifications } from '../apps/server/notifications.ts'
import { ownedWork } from '../apps/server/ownership.ts'
import { acceptBuild, latestBuild, parseBuild } from '../apps/server/builds.ts'
import { buildEvent, quality } from './build-fixture.ts'
import type { Permission } from '../packages/contracts/model.ts'
import { command } from '../packages/contracts/commands.ts'
import { scenario, sampleBrief } from './fixtures.ts'

const value = { name: 'Week', goal: 'Export', start: '2028-02-01', end: '2028-02-08' }
const ref = ({ id, version }: { id: string; version: number }) => ({ id, version })
function setup(t: TestContext, patch: Record<string, unknown> = {}) {
  const app = scenario(t, patch, () => '2028-02-08T08:08:08.000Z')
  const { ctx, store, id, read } = app
  const runs = new Runs(store)
  const act = (input: unknown, role: Permission = 'product', key: string = randomUUID()) =>
    executeCommand(ctx(role), runs, key, input)
  const withdraw = () => {
    const iteration = activeIteration(ctx(), id)
    return {
      type: 'requirement.withdraw',
      ...ref(read()),
      reason: 'Defer customer export',
      iteration: iteration ? ref(iteration) : null,
    }
  }
  const restore = () => ({ type: 'requirement.restore', ...ref(read()), reason: 'Approved scope' })
  const list = (role: Permission) =>
    notifications(ctx(role), { kind: 'all', state: 'all', offset: 0 })
  const lock = (role: Permission = 'product') => detail(ctx(role), id).withdrawalLock
  return { ...app, act, runs, withdraw, restore, list, lock }
}

for (const stage of [
  'definition',
  'design',
  'review',
  'development',
  'codeReview',
  'acceptance',
] as const)
  test('restoration keeps the evidence, reviewer exclusions and stage at ' + stage, (t) => {
    const { advance, change, read, act, withdraw, restore, member, list, id, store } = setup(t, {
      separateReviews: true,
    })
    member('developer').roles.push('reviewer')
    change({ type: 'requirement.update', value: { ...sampleBrief, due: '2028-02-02' } })
    advance(stage)
    if (stage === 'definition')
      change({ type: 'requirement.ask', question: 'Which type?' }, 'developer')
    if (stage === 'development')
      change({ type: 'task.move', taskId: 'T-1', status: 'doing' }, 'developer')
    if (stage === 'acceptance')
      change(
        { type: 'review.check', criterion: 0, verdict: 'passed', evidence: 'Recorded test' },
        'reviewer',
      )
    const before = read()
    act({ type: 'favorite.set', id, active: true }, 'viewer')
    const personal = list('product')
    assert.equal(personal.unread, stage === 'definition' ? 3 : 2)
    act(
      {
        type: 'notification.readAll',
        stamp: personal.stamp,
        today: personal.today,
        through: personal.through,
      },
      'product',
    )
    assert.equal(list('product').unread, 0)
    const input = withdraw()
    act(input)
    const paused = read()
    assert.deepEqual(paused, {
      ...before,
      version: before.version + 1,
      status: 'withdrawn',
      withdrawal: {
        actor: { id: 'product', name: 'product' },
        at: store.now(),
        reason: input.reason,
      },
    })
    for (const role of ['product', 'reviewer', 'developer'] as const)
      assert.equal(list(role).all, 0)
    assert.equal(list('viewer').unread, 1)
    assert.match(JSON.stringify(list('viewer').items[0]?.source), /requirement.withdraw/)
    assert.throws(() => act(withdraw()), /已撤回/)
    act(restore(), 'admin')
    assert.deepEqual(read(), { ...before, version: before.version + 2 })
    assert.equal(list('product').unread, personal.all)
    assert.equal(list('viewer').unread, 1)
    assert.match(JSON.stringify(list('viewer').items[0]?.source), /requirement.restore/)
    assert.throws(() => act(restore()), /已撤回/)
    if (stage === 'review' || stage === 'codeReview' || stage === 'acceptance') {
      assert.equal(list('reviewer').unread, 1)
      assert.ok(!list('developer').items.some((n) => n.source.kind === 'review'))
      assert.throws(
        () => change({ type: 'review.decide', outcome: 'approve', reason: 'Self' }, 'developer'),
        /其他成员/,
      )
    }
    if (stage === 'acceptance') {
      assert.throws(
        () =>
          change(
            { type: 'review.decide', outcome: 'approve', reason: 'Missing check' },
            'reviewer',
          ),
        /验收/,
      )
      change(
        { type: 'review.check', criterion: 1, verdict: 'passed', evidence: 'Final report' },
        'reviewer',
      )
      change({ type: 'review.decide', outcome: 'approve', reason: 'Reviewed' }, 'reviewer')
      assert.equal(read().stage, 'release')
    }
  })

test('project and revision boundaries, strict reasons, replay and redacted plugin subscriptions', (t) => {
  const { act, ctx, store, read, id, config, member, withdraw, restore } = setup(t, {
    subscriptions: [
      {
        id: 'ext',
        name: 'Subscriber',
        events: ['requirement', 'iteration'],
        url: 'https://example.org/events',
        signingKey: 'SIGN',
      },
    ],
  })
  const old = withdraw()
  store.atomic(() => store.insert('TWO', 'requirement', read(), 'TWO-1'))
  assert.throws(() => act({ ...old, id: 'TWO-1' }))
  for (const fields of [
    { reason: '' },
    { reason: ' ' },
    { reason: 'abc\ndef' },
    { reason: 'ab\u2028cd' },
    { reason: 't'.repeat(481) },
    { iteration: undefined },
    { iteration: { id, version: 1, name: 'bad' } },
    { version: 0 },
    { status: 'withdrawn' },
  ])
    assert.equal(command.safeParse({ ...old, ...fields }).success, false)
  const noAccess = ['viewer', 'developer', 'reviewer', 'operator'] as const
  for (const role of noAccess) assert.throws(() => act(old, role), /权限/)
  const plan = act({ type: 'iteration.create', value })
  act({ type: 'iteration.add', ...plan, items: [ref(read())] })
  assert.throws(() => act(old), /迭代范围/)
  const input = withdraw()
  const key = randomUUID()
  new Plugins(config, store)
  const saved = act(input, 'product', key)
  assert.deepEqual(act(input, 'product', key), saved)
  assert.throws(() => act({ ...input, reason: 'Changed' }, 'product', key), /请求编号/)
  assert.throws(() => act(input), /已更新/)
  const record = detail(ctx('viewer'), id).item.withdrawal!
  assert.deepEqual(record.iteration, { id: plan.id, name: value.name })
  const resume = restore()
  assert.equal(command.safeParse({ ...resume, iteration: null }).success, false)
  for (const role of noAccess) assert.throws(() => act(resume, role), /权限/)
  member('product').roles = ['viewer']
  assert.throws(() => act(input, 'product', key), /权限/)
  const next = randomUUID()
  act(resume, 'admin', next)
  assert.throws(() => act(input, 'admin', key), /已更新/)
  member('admin').roles = ['viewer']
  assert.throws(() => act(resume, 'admin', next), /权限/)
  const history = store.history('ONE').slice(0, 3)
  assert.deepEqual(
    history.map((e) => e.type),
    ['requirement.restore', 'requirement.withdraw', 'iteration.withdraw'],
  )
  assert.match(history[0]!.note, /Approved scope/)
  assert.match(history[1]!.note, /v1.*Week.*Defer customer export/)
  const deliveries = store.list('ONE', 'delivery')
  assert.deepEqual(
    deliveries.map((d) => d.event.type),
    history.map((e) => e.type),
  )
  assert.ok(deliveries.every((d) => d.event.note === '' && !d.event.actor.name))
  assert.ok(!JSON.stringify(deliveries).includes(input.reason))
  assert.ok(!JSON.stringify(deliveries).includes(resume.reason))
  assert.equal(store.get('TWO', 'requirement', 'TWO-1').version, 1)
})

test('an open plan is removed atomically, with no accidental carryover or edits to prior snapshots', (t) => {
  const { ctx, act, store, read, id, withdraw, restore } = setup(t)
  const first = act({ type: 'iteration.create', value })
  const next = act({
    type: 'iteration.create',
    value: { ...value, name: 'Next', end: '2028-02-10' },
  })
  const second = act({ type: 'requirement.create', items: [], value: sampleBrief })
  const items = [ref(read()), { id: second.id, version: 1 }]
  const linked = act({ type: 'iteration.add', ...first, items })
  const assigned = withdraw()
  const close = (plan: string, destination: unknown) => {
    const details = iterationDetails(ctx(), plan)
    return {
      type: 'iteration.close',
      ...ref(details.plan),
      snapshot: details.snapshot,
      destination,
      reason: 'Review',
    }
  }
  act(close(linked.id, next))
  const closed = iterationDetails(ctx(), first.id)
  assert.throws(() => act(assigned), /迭代范围/)
  const moved = withdraw()
  act({
    type: 'iteration.update',
    ...moved.iteration!,
    value: { ...value, name: 'Edited', end: '2028-02-12' },
  })
  assert.throws(() => act(moved), /迭代范围/)
  const request = withdraw()
  const staleClosure = close(next.id, 'backlog')
  const before = iterationDetails(ctx(), next.id)
  const audit = store.history('ONE')
  const prev = read()
  const key = randomUUID()
  store.db.exec(
    "CREATE TRIGGER fail_withdraw BEFORE UPDATE ON records WHEN NEW.kind='requirement' BEGIN SELECT RAISE(ABORT,'injected'); END;",
  )
  assert.throws(() => act(request, 'product', key), /injected/)
  assert.deepEqual(read(), prev)
  assert.deepEqual(store.history('ONE'), audit)
  assert.deepEqual(iterationDetails(ctx(), next.id), before)
  store.db.exec('DROP TRIGGER fail_withdraw')
  act(request, 'product', key)
  assert.equal(activeIteration(ctx(), id), undefined)
  const result = iterationDetails(ctx(), next.id)
  assert.equal(result.plan.version, before.plan.version + 1)
  assert.deepEqual(
    result.rows.map((item) => item.id),
    [second.id],
  )
  assert.throws(() => act(staleClosure), /已更新/)
  assert.equal(availableWork(ctx(), { offset: 0, q: id }).total, 0)
  act(restore())
  assert.equal(activeIteration(ctx(), id), undefined)
  assert.equal(availableWork(ctx(), { offset: 0, q: id }).total, 1)
  assert.deepEqual(iterationDetails(ctx(), next.id), result)
  assert.deepEqual(iterationDetails(ctx(), first.id), closed)
})

test('database restart replays the same withdrawal and preserves reason and revision through restoration', (t) => {
  const { ctx, withdraw, read, id } = setup(t)
  const root = mkdtempSync(join(tmpdir(), 'vo-planning-withdrawal-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const file = join(root, 'server.sqlite')
  const key = randomUUID()
  const input = withdraw()
  const apply = (store: Store) =>
    executeCommand({ ...ctx('product'), store }, new Runs(store), key, input)
  const first = new Store(file)
  try {
    first.atomic(() => first.insert('ONE', 'requirement', read(), id))
    assert.equal(apply(first).version, 2)
  } finally {
    first.close()
  }
  const store = new Store(file)
  t.after(() => store.close())
  assert.equal(apply(store).version, 2)
  const paused = store.get('ONE', 'requirement', id)
  assert.equal(paused.withdrawal?.reason, input.reason)
  assert.equal(store.history('ONE').length, 1)
  const restored = { type: 'requirement.restore', id, version: 2, reason: 'Resume' }
  executeCommand({ ...ctx(), store }, new Runs(store), randomUUID(), restored)
  assert.equal(apply(store).version, 2)
  const latest = store.get('ONE', 'requirement', id)
  assert.equal(latest.version, 3)
  assert.equal(latest.status, undefined)
  assert.equal(latest.withdrawal, undefined)
  assert.equal(store.history('ONE').length, 2)
})

test('a queued run blocks withdrawal even when the user holds a current requirement revision', (t) => {
  const { act, project, runs, lock, withdraw, id } = setup(t)
  runs.claim(project, 'local', ['codex'])
  const input = withdraw()
  const run = act({
    type: 'run.queue',
    id,
    version: input.version,
    role: 'analyst',
    engine: 'codex',
  })
  assert.equal(lock(), 'run')
  assert.equal(lock('viewer'), undefined)
  assert.throws(() => act(input), /AI/)
  act({ type: 'run.cancel', id: run.id })
  assert.equal(lock(), undefined)
  act(input)
  assert.equal(runs.claim(project, 'local', ['codex']), null)
})

for (const route of ['approved', 'failed', 'rolledBack'] as const)
  test(
    'release withdrawal respects a previous ' + route + ' plan and independent reviewer return',
    (t) => {
      const { act, advance, read, lock, withdraw, restore } = setup(t, { separateReviews: true })
      const submit = (type: string, data: object = {}, role: Permission = 'operator') =>
        act({ type: 'release.' + type, ...ref(read()), ...data }, role)
      const approve = () => submit('decide', { outcome: 'approve', reason: 'Reviewed' }, 'reviewer')
      const receipt = (success: boolean) =>
        submit('receipt', {
          attempt: read().releases.at(-1)!.attempts.at(-1)!.id,
          success,
          evidence: 'Job URL',
        })
      const rework = () => submit('rework', { reason: 'Follow up' }, 'reviewer')
      advance('release')
      assert.equal(lock(), 'release')
      assert.throws(() => act(withdraw()), /退回开发/)
      submit('plan', {
        environment: 'stage',
        artifact: 'app:v2',
        fallback: 'app:v1',
        strategy: 'Deploy',
      })
      approve()
      assert.equal(lock(), 'release')
      assert.throws(() => act(withdraw()), /退回开发/)
      assert.throws(() => submit('rework', { reason: 'Self' }, 'product'), /权限/)
      if (route === 'approved') {
        rework()
        const before = read()
        assert.equal(before.stage, 'development')
        assert.equal(before.releases[0]!.state, 'rejected')
        assert.equal(lock(), undefined)
        act(withdraw())
        act(restore())
        assert.deepEqual(read(), { ...before, version: before.version + 2 })
        return
      }
      submit('dispatch')
      assert.equal(lock(), 'dispatch')
      assert.throws(() => act(withdraw()), /下发/)
      receipt(route === 'rolledBack')
      assert.equal(lock(), 'dispatch')
      assert.throws(() => act(withdraw()), /下发/)
      if (route === 'rolledBack') {
        assert.equal(read().stage, 'observation')
        submit('rollback', { reason: 'Metrics' })
        approve()
        submit('dispatch')
        receipt(true)
        assert.equal(read().stage, 'development')
        assert.equal(read().releases[0]!.state, 'rolledBack')
        assert.equal(lock(), 'dispatch')
        assert.throws(() => act(withdraw()), /下发/)
      }
    },
  )

test('a delivered item can neither disappear through withdrawal nor return through restore', (t) => {
  const { store, read, act, withdraw, restore, lock } = setup(t)
  store.atomic(() => store.save('ONE', 'requirement', { ...read(), stage: 'done' }))
  assert.equal(lock(), undefined)
  for (const input of [withdraw(), restore()]) assert.throws(() => act(input), /已交付/)
})

test('restoring after a departure exposes invalid assignments for handover and keeps the original submitted plan', (t) => {
  const { ctx, advance, read, project, id, act, withdraw, restore } = setup(t)
  advance('development')
  const prior = read().designs.at(-1)!.submittedPlan
  act(withdraw())
  project.members = project.members.filter((m) => m.id !== 'developer')
  const missing = () => ownedWork(ctx('product'), {})
  assert.equal(missing().total, 0)
  act(restore())
  const item = missing().items[0]!
  assert.equal(item.id, id)
  assert.deepEqual(
    item.positions.map((p) => [p.task?.id, p.health]),
    [
      ['T-1', 'missing'],
      ['T-2', 'missing'],
    ],
  )
  act({
    type: 'requirement.handover',
    owner: 'admin',
    reason: 'Continued coverage',
    assignments: item.positions.map(({ from, task }) => ({ ...ref(item), from, taskId: task!.id })),
  })
  assert.equal(missing().total, 0)
  assert.ok(read().tasks.every((task) => task.owner === 'admin'))
  assert.deepEqual(read().designs.at(-1)!.submittedPlan, prior)
})

test('withdrawal invalidates old build adoption while a submitted revision keeps its approved evidence', (t) => {
  const { store, project, id, read, advance, change, act, withdraw, restore } = setup(t, {
    quality,
  })
  advance('development')
  for (const task of read().tasks)
    change({ type: 'task.move', taskId: task.id, status: 'done', evidence: 'PR 41' }, 'developer')
  const upload = (external: string) =>
    acceptBuild(
      store,
      project,
      parseBuild(buildEvent(id, read().version, external), {
        'content-type': 'application/cloudevents+json',
      }),
    )
  const obsolete = upload('B1')
  act(withdraw())
  assert.throws(() => upload('B2'), /已撤回/)
  act(restore())
  assert.equal(latestBuild(store, project, read()), undefined)
  const submit = (build: string) =>
    change({ type: 'review.submit', build, evidence: 'PR 41' }, 'developer')
  assert.throws(() => submit(obsolete.id), /构建/)
  submit(upload('B3').id)
  const submitted = read()
  assert.equal(submitted.stage, 'codeReview')
  assert.ok(submitted.build)
  act(withdraw())
  act(restore())
  assert.equal(read().submittedRevision, submitted.submittedRevision)
  assert.deepEqual(latestBuild(store, project, read()), submitted.build)
})
