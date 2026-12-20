import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { executeCommand } from '../apps/server/commands.ts'
import { ownedWork } from '../apps/server/ownership.ts'
import { Runs } from '../apps/server/runs.ts'
import { resourceRevision } from '../apps/server/probes.ts'
import { Plugins } from '../apps/server/plugins.ts'
import { Store } from '../apps/server/store.ts'
import { notifications } from '../apps/server/notifications.ts'
import { page, pageQuery } from '../apps/server/views.ts'
import { acceptBuild, parseBuild, latestBuild } from '../apps/server/builds.ts'
import { buildEvent, quality } from './build-fixture.ts'
import { scenario, sampleBrief } from './fixtures.ts'
import { handover, handoverLimit, type Handover } from '../packages/contracts/ownership.ts'
import type { Permission } from '../packages/contracts/model.ts'

function setup(t: TestContext, patch: Record<string, unknown> = {}) {
  let now = Date.parse('2028-02-29T12:00:00.000Z')
  const tick = () => (now += 1000)
  const app = scenario(t, patch, () => new Date(now).toISOString())
  const { store, ctx, id, read } = app
  const runs = new Runs(store)
  const act = (input: unknown, role: Permission = 'product', key: string = randomUUID()) =>
    executeCommand(ctx(role), runs, key, input)
  const list = (role: Permission) =>
    notifications(ctx(role), { kind: 'all', state: 'all', offset: 0 })
  const mine = (role: Permission) =>
    page(ctx(role), pageQuery.parse({ kind: 'requirement', scope: 'mine' }))
  const ref = (taskId?: string) => ({
    id,
    version: read().version,
    from: taskId ? read().tasks.find((t) => t.id === taskId)!.owner : read().owner,
    taskId,
  })
  const command = (assignments: Handover['assignments'] = [ref()], owner = 'admin'): Handover => ({
    type: 'requirement.handover',
    assignments,
    owner,
    reason: 'Team coverage',
  })
  const preview = () => ownedWork(ctx('product'), { requirement: id }).items[0]!
  return { ...app, tick, act, runs, ref, list, mine, command, preview }
}

test('one version and audit per requirement, with personal deadlines and signer history intact', (t) => {
  const { act, read, id, store, config, member, change, advance, list, mine, ref, command } = setup(
    t,
    {
      subscriptions: [
        {
          id: 'ext',
          name: 'Example',
          events: ['requirement'],
          url: 'https://example.org/events',
          signingKey: 'SIGN',
        },
      ],
    },
  )
  change({ type: 'requirement.update', value: { ...sampleBrief, due: '2028-02-28' } })
  advance('development')
  change({ type: 'task.move', taskId: 'T-1', status: 'done', evidence: 'PR 23' }, 'developer')
  change({ type: 'task.move', taskId: 'T-2', status: 'doing' }, 'developer')
  act({ type: 'favorite.set', id, active: true }, 'viewer')
  const second = act({ type: 'requirement.create', items: [], value: sampleBrief })
  const before = read()
  assert.equal(list('developer').all, 2)
  assert.equal(mine('product').total, 2)
  const input = command([ref(), ref('T-2'), { id: second.id, version: 1, from: 'product' }])
  const key = randomUUID()
  new Plugins(config, store)
  const applied = act(input, 'product', key)
  assert.deepEqual(act(input, 'product', key), applied)
  assert.throws(() => act({ ...input, reason: 'new' }, 'product', key), /请求编号/)
  assert.throws(() => act(input), /已更新/)
  assert.deepEqual(read(), {
    ...before,
    version: before.version + 1,
    owner: 'admin',
    tasks: [before.tasks[0], { ...before.tasks[1], owner: 'admin' }],
  })
  assert.equal(store.get('ONE', 'requirement', second.id).version, 2)
  assert.equal(list('developer').all, 0)
  assert.equal(list('product').all, 0)
  assert.equal(list('admin').unread, 3)
  assert.equal(list('viewer').items[0]?.source.kind, 'following')
  assert.equal(mine('product').total, 0)
  assert.equal(mine('developer').total, 0)
  assert.equal(mine('admin').total, 2)
  const activity = store.history('ONE').filter((e) => e.type === input.type)
  assert.equal(activity.length, 2)
  assert.equal(activity[1]?.actor.id, 'product')
  assert.match(activity[1]!.note, /product.*T-2 developer → admin.*Team coverage/)
  const deliveries = store.list('ONE', 'delivery')
  assert.equal(deliveries.length, 2)
  assert.ok(deliveries.every((d) => d.event.note === '' && !d.event.actor.name))
  assert.ok(!JSON.stringify(deliveries).includes(input.reason))
  member('product').roles = ['viewer']
  assert.throws(() => act(input, 'product', key), /权限/)
})

test('a stale or incompatible reference, changed permission or injected write failure aborts the entire batch', (t) => {
  const { act, store, member, change, advance, id, read, ref, command, list } = setup(t)
  advance('development')
  const next = act({ type: 'requirement.create', items: [], value: sampleBrief })
  const other = { id: next.id, version: 1, from: 'product' }
  const input = command([ref(), ref('T-2'), other])
  const before = read()
  const previous = list('admin')
  const history = store.history('ONE')
  for (const role of ['operator', 'viewer', 'developer', 'reviewer'] as const)
    assert.throws(() => act(input, role), /权限/)
  for (const owner of ['reviewer', 'operator', 'viewer', 'product', 'developer', 'nobody'])
    assert.throws(() => act({ ...input, owner }))
  member('admin').roles = ['operator']
  assert.throws(() => act(input), /权限/)
  member('admin').roles = ['admin']
  for (const bad of [
    { ...other, version: 2 },
    { ...other, from: 'admin' },
    { ...other, id: 'TWO-2' },
    { ...other, id, version: 2, taskId: 'T-1' },
    { ...other, taskId: 'T-1' },
  ]) {
    assert.throws(() => act(command([ref(), ref('T-2'), bad])))
  }
  for (const extra of [
    { assignments: [] },
    { assignments: [ref(), ref()] },
    { reason: '  ' },
    { reason: 'a\nb' },
    { extra: 'unknown' },
    {
      assignments: Array.from({ length: handoverLimit + 1 }, (_, i) => ({
        ...other,
        id: 'ONE-' + i,
      })),
    },
  ])
    assert.equal(handover.safeParse({ ...input, ...extra }).success, false)
  store.db.exec(
    `CREATE TRIGGER fail_batch BEFORE UPDATE ON records WHEN NEW.id='${next.id}' BEGIN SELECT RAISE(ABORT,'injected'); END;`,
  )
  assert.throws(() => act(input), /injected/)
  assert.deepEqual(read(), before)
  assert.deepEqual(list('admin'), previous)
  assert.deepEqual(store.history('ONE'), history)
  change({ type: 'task.move', taskId: 'T-1', status: 'done', evidence: 'PR' })
  assert.throws(() => act(command([ref('T-1')])), /未完成/)
  assert.throws(() => act(input), /已更新/)
})

test('active runs and submitted staffing block task changes without moving reviewer exclusions', (t) => {
  const { id, act, project, change, advance, runs, ref, command, preview, read } = setup(t, {
    separateReviews: true,
  })
  runs.claim(project, 'local', ['claude'])
  const queued = act({ type: 'run.queue', id, version: 1, role: 'analyst', engine: 'claude' })
  assert.equal(preview().positions[0]!.lock, 'run')
  assert.throws(() => act(command()), /AI/)
  act({ type: 'run.cancel', id: queued.id })
  project.members.find((m) => m.id === 'developer')!.roles.push('reviewer')
  advance('review')
  assert.equal(preview().positions[1]!.lock, 'review')
  assert.throws(() => act(command([ref('T-1')])), /当前阶段/)
  const snapshot = read()
  act(command())
  assert.deepEqual(read().designs, snapshot.designs)
  assert.equal(read().submittedRevision, snapshot.submittedRevision)
  assert.throws(
    () => change({ type: 'review.decide', outcome: 'approve', reason: 'Self' }, 'developer'),
    /其他成员/,
  )
  change({ type: 'review.decide', outcome: 'approve', reason: 'Reviewed' }, 'reviewer')
  act(command([ref('T-1')]))
  assert.equal(read().tasks[0]!.owner, 'admin')
  assert.equal(read().designs[0]?.submittedPlan?.[0]?.owner, 'developer')
})

test('a fresh CI check is required after development handover', (t) => {
  const { id, store, project, change, advance, read, act, command, preview } = setup(t, { quality })
  advance('development')
  for (const task of read().tasks)
    change({ type: 'task.move', taskId: task.id, status: 'done', evidence: 'PR 5' })
  const send = (key: string) =>
    acceptBuild(
      store,
      project,
      parseBuild(buildEvent(id, read().version, key), {
        'content-type': 'application/cloudevents+json',
      }),
    )
  const first = send('B1')
  assert.equal(latestBuild(store, project, read())?.id, first.id)
  assert.ok(preview().recheck)
  act(command())
  assert.equal(latestBuild(store, project, read()), undefined)
  const submit = (build: string) => change({ type: 'review.submit', build, evidence: 'PR 5' })
  assert.throws(() => submit(first.id), /构建/)
  submit(send('B2').id)
  assert.equal(read().stage, 'codeReview')
})

for (const rollback of [false, true])
  test('deployment lock followed by ' + (rollback ? 'rollback' : 'verified delivery'), (t) => {
    const { id, act, read, advance, command, preview, store, member, project, tick } = setup(t)
    advance('release')
    const post = (type: string, data: object = {}) =>
      act({ type: 'release.' + type, id, version: read().version, ...data }, 'admin')
    post('plan', {
      environment: 'stage',
      artifact: 'orders:v2',
      fallback: 'orders:v1',
      strategy: 'deploy',
    })
    const request = read().releases[0]!
    act(command())
    assert.deepEqual(read().releases[0], request)
    post('decide', { outcome: 'approve', reason: 'Reviewed' })
    post('dispatch')
    assert.equal(preview().positions[0]?.lock, 'dispatch')
    assert.throws(() => act(command(undefined, 'product')), /回执/)
    post('receipt', {
      attempt: read().releases[0]!.attempts[0]!.id,
      success: true,
      evidence: 'Deployment',
    })
    assert.equal(preview().positions[0]?.lock, undefined)
    if (rollback) {
      post('rollback', { reason: 'Metrics regression' })
      post('decide', { outcome: 'approve', reason: 'Confirmed' })
      post('dispatch')
      assert.equal(preview().positions[0]?.lock, 'dispatch')
      assert.throws(() => act(command(undefined, 'product')), /回执/)
      return
    }
    tick()
    store.atomic(() =>
      store.insert('ONE', 'probe', {
        requirement: id,
        attempt: read().releases[0]!.attempts[0]!.id,
        resource: 'probe',
        startedAt: store.now(),
        resourceRevision: resourceRevision(project.resources[0]!),
        summary: 'Healthy',
        status: 'healthy',
        checkedBy: member('operator'),
        latencyMs: 12,
      }),
    )
    post('close', { evidence: 'Verified' })
    assert.equal(preview(), undefined)
    assert.throws(() => act(command(undefined, 'product')), /已交付/)
  })

test('restart keeps the receipt, audit and new work list', (t) => {
  const { ctx, read, command } = setup(t)
  const root = mkdtempSync(join(tmpdir(), 'vo-planning-ownership-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const file = join(root, 'server.sqlite')
  const key = randomUUID()
  const payload = command()
  const apply = (store: Store) =>
    executeCommand({ ...ctx('product'), store }, new Runs(store), key, payload)
  const first = new Store(file)
  try {
    first.atomic(() => first.insert('ONE', 'requirement', read(), read().id))
    assert.equal(apply(first).version, 2)
  } finally {
    first.close()
  }
  const store = new Store(file)
  t.after(() => store.close())
  assert.equal(apply(store).version, 2)
  assert.equal(store.history('ONE').length, 1)
  assert.equal(ownedWork({ ...ctx(), store }, { member: 'admin' }).total, 1)
  assert.equal(ownedWork({ ...ctx(), store }, { member: 'product' }).total, 0)
})
