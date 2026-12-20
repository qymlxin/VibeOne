import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { sampleBrief, scenario, fixture, loopback, type WithoutRef } from './fixtures.ts'
import { maxIterationScope, maxOpenIterations } from '../packages/contracts/iteration-limits.ts'
import { iterationReport, iterationList } from '../packages/contracts/iterations.ts'
import { command, type ReleaseCommand } from '../packages/contracts/commands.ts'
import { Store } from '../apps/server/store.ts'
import { executeCommand } from '../apps/server/commands.ts'
import { Runs } from '../apps/server/runs.ts'
import { releaseCommand } from '../apps/server/releases.ts'
import { Probes } from '../apps/server/probes.ts'
import { readEvidence } from '../apps/server/evidence.ts'
import {
  iterationDetails,
  activeIteration,
  iterationPage,
  availableWork,
} from '../apps/server/iteration-views.ts'
import type { Permission } from '../packages/contracts/model.ts'

const value = { name: 'Milestone', goal: 'Verify refunds', start: '2028-03-02', end: '2028-03-04' }
const create = { type: 'iteration.create', value }
const ref = ({ id, version }: { id: string; version: number }) => ({ id, version })
const fixed = '2028-03-04T08:09:30.000Z'

function setup(t: TestContext, patch: Record<string, unknown> = {}) {
  let now = Date.parse(fixed)
  const base = scenario(t, patch, () => new Date(now).toISOString())
  const { store, read, ctx } = base
  const runs = new Runs(store)
  const act = (payload: unknown, role: Permission = 'product', key: string = randomUUID()) =>
    executeCommand(ctx(role), runs, key, payload)
  const plan = act(create, 'admin')
  const add = { type: 'iteration.add', ...plan, items: [ref(read())] }
  const next = () => act({ ...create, value: { ...value, name: 'Next', end: '2028-03-10' } })
  const current = () => store.get('ONE', 'iteration', plan.id)
  const review = () => iterationDetails(ctx('viewer'), plan.id)
  const finish = (destination?: unknown) => ({
    type: 'iteration.close',
    ...ref(current()),
    snapshot: review().snapshot,
    reason: 'Reviewed scope',
    destination,
  })
  return {
    ...base,
    act,
    plan,
    add,
    review,
    next,
    current,
    finish,
    tick: (ms: number) => {
      now += ms
    },
  }
}

test('only project administrators and product owners may plan, stale updates and replays are checked', (t) => {
  const { act, add, plan, store, read, current, ctx } = setup(t)
  for (const role of ['viewer', 'developer', 'reviewer', 'operator'] as const) {
    for (const payload of [create, add, { type: 'iteration.update', ...plan, value }])
      assert.throws(() => act(payload, role), /权限/)
  }
  for (const name of ['milestone', 'MILESTONE', 'Ｍilestone', ' Milestone '])
    assert.throws(() => act({ ...create, value: { ...value, name } }), /同名/)
  const before = read()
  const key = randomUUID()
  const saved = act(add, 'product', key)
  const audit = store.history('ONE', { requirement: before.id })
  assert.equal(audit[0]!.actor.id, 'product')
  assert.equal(audit[0]!.type, 'iteration.add')
  assert.equal(audit[0]!.subject, plan.id)
  assert.deepEqual(act(add, 'product', key), saved)
  assert.throws(
    () => act({ ...create, value: { ...value, name: 'different' } }, 'product', key),
    /请求编号/,
  )
  assert.equal(store.history('ONE', { requirement: before.id }).length, audit.length)
  assert.throws(() => act(add), /已更新/)
  assert.throws(() => act({ ...add, ...saved }), /已经排期/)
  assert.throws(() => command.parse({ ...add, items: [...add.items, ...add.items] }))
  assert.throws(() => command.parse({ ...add, users: ['admin'] }))
  const updated = act({
    type: 'iteration.update',
    ...saved,
    value: { ...value, name: 'Replacement' },
  })
  assert.equal(current().version, updated.version)
  assert.equal(activeIteration(ctx(), before.id)?.name, 'Replacement')
  assert.deepEqual(read(), before)
  assert.equal(store.history('ONE')[0]!.type, 'iteration.update')
})
test('bulk membership rejects foreign, duplicate, stale, completed or unavailable work without partial changes', (t) => {
  const { ctx, act, store, add, next, current, read, change } = setup(t)
  const target = next()
  const other = act({ type: 'requirement.create', items: [], value: sampleBrief })
  store.atomic(() => store.insert('TWO', 'requirement', read(), 'TWO-1'))
  for (const ref of [
    { id: 'TWO-1', version: 1 },
    { id: 'missing', version: 1 },
    { id: other.id, version: 7 },
  ]) {
    assert.throws(() => act({ ...add, items: [...add.items, ref] }))
    assert.equal(current().version, 1)
    assert.equal(current().items.length, 0)
  }
  change({ type: 'requirement.confirm' }, 'product')
  assert.throws(() => act(add), /已更新/)
  store.atomic(() =>
    store.save('ONE', 'requirement', {
      ...store.get('ONE', 'requirement', other.id),
      stage: 'done',
    }),
  )
  assert.throws(() => act({ ...add, items: [ref(read()), { id: other.id, version: 2 }] }), /已交付/)
  assert.equal(availableWork(ctx(), { q: '', offset: 0 }).total, 1)
  const latest = { ...add, items: [ref(read())] }
  act(latest)
  assert.throws(() => act({ ...latest, ...target }), /已经排期/)
  assert.equal(activeIteration(ctx(), read().id)?.id, current().id)
})
test('a reasoned transfer revises both plans and returning to backlog keeps the same work', (t) => {
  const { ctx, act, store, plan, add, next, read, current } = setup(t)
  const target = next()
  const source = act(add)
  const move = {
    type: 'iteration.move',
    ...source,
    item: ref(read()),
    destination: target,
    reason: 'Owner reassigned',
  }
  assert.throws(() => act({ ...move, destination: source }), /其他迭代/)
  assert.throws(() => act({ ...move, destination: { ...target, version: 999 } }), /已更新/)
  assert.throws(() => act({ ...move, item: { id: 'ONE-9', version: 1 } }), /不在/)
  assert.throws(() => act({ ...move, item: { id: read().id, version: 7 } }), /已更新/)
  assert.throws(() => act({ ...move, reason: ' ' }))
  assert.throws(() => act(move, 'reviewer'), /权限/)
  const before = read()
  act(move)
  assert.deepEqual(current().items, [])
  assert.equal(current().version, 3)
  const receiving = store.get('ONE', 'iteration', target.id)
  assert.deepEqual(receiving.items, [before.id])
  assert.equal(receiving.version, 2)
  assert.equal(activeIteration(ctx(), before.id)?.id, target.id)
  assert.throws(() => act(move), /已更新/)
  act({ ...move, ...ref(receiving), destination: 'backlog' })
  assert.equal(activeIteration(ctx(), before.id), undefined)
  assert.deepEqual(read(), before)
  assert.equal(availableWork(ctx(), { q: '', offset: 0 }).items[0]?.id, before.id)
  assert.equal(store.history('ONE', { requirement: before.id })[2]!.subject, plan.id)
})
test('closure checks UTC cutoff, current evidence, target revision and a later end date', (t) => {
  const { act, add, ctx, store, plan, next, finish, tick, change, current } = setup(t)
  const target = next()
  const earlier = act({ ...create, value: { ...value, name: 'Other' } })
  act(add)
  assert.throws(() => act(finish()), /去向/)
  assert.throws(() => act(finish(target), 'viewer'), /权限/)
  assert.throws(() => act(finish(earlier)), /结束日更晚/)
  assert.equal(command.safeParse(finish(current())).success, false)
  assert.throws(() => act(finish(ref(current()))), /其他迭代/)
  const approved = finish(target)
  const revised = act({
    type: 'iteration.update',
    ...target,
    value: { ...value, name: 'Next', end: '2028-03-12' },
  })
  assert.throws(() => act(approved), /更新/)
  const cutoff = finish(revised)
  tick(86400000)
  assert.throws(() => act(cutoff), /交付进展/)
  const drift = finish(revised)
  change({ type: 'requirement.confirm' }, 'product')
  assert.throws(() => act(drift), /交付进展/)
  assert.equal(current().status, 'open')
  tick(10 * 86400000)
  assert.throws(() => act(finish(revised)), /已经过期/)
  assert.equal(iterationDetails(ctx(), revised.id).rows.length, 0)
  assert.equal(store.history('ONE').filter((e) => e.type === 'iteration.close').length, 0)
  assert.equal(plan.id, current().id)
})
test('audit failure rolls back the target and source together and permits the same reviewed request to retry', (t) => {
  const { ctx, act, add, store, next, finish, review, read, current } = setup(t)
  const target = next()
  act(add)
  const close = finish(target)
  const before = store.history('ONE').length
  const key = randomUUID()
  store.onEvent = (e) => {
    if (e.type === 'iteration.close') throw Error('write failed')
  }
  assert.throws(() => act(close, 'product', key), /write failed/)
  assert.equal(store.history('ONE').length, before)
  assert.equal(current().status, 'open')
  assert.equal(iterationDetails(ctx(), target.id).rows.length, 0)
  store.onEvent = undefined
  const result = act(close, 'product', key)
  assert.deepEqual(act(close, 'product', key), result)
  const report = iterationReport.parse(JSON.parse(JSON.stringify(review())))
  assert.equal(report.closed?.destination?.id, target.id)
  assert.equal(report.closed?.by.id, 'product')
  assert.equal(report.snapshot, undefined)
  assert.equal(report.rows.length, 1)
  assert.equal(activeIteration(ctx(), read().id)?.id, target.id)
  store.atomic(() =>
    store.save('ONE', 'requirement', { ...read(), title: 'New title', stage: 'done' }),
  )
  assert.equal(iterationDetails(ctx(), target.id).plan.delivered, 1)
  assert.equal(availableWork(ctx(), { q: '', offset: 0 }).total, 0)
  const page = iterationList.parse(iterationPage(ctx(), { offset: 0, status: 'closed' }))
  assert.equal(page.items[0]!.delivered, 0)
  assert.equal(review().rows[0]!.title, sampleBrief.title)
  assert.equal(review().rows[0]!.stage, 'definition')
  for (const command of [
    { ...add, ...result },
    { type: 'iteration.update', ...result, value },
    { ...close, ...result },
  ])
    assert.throws(() => act(command), /已结项/)
})
test('a real manual deployment changes the observation signal and delivery total without bypassing checks', async (t) => {
  const url = await loopback(t, (_req, res) => res.writeHead(200).end())
  const { advance, act, add, read, store, id, config, ctx, review, tick, finish, current } = setup(
    t,
    {
      resources: [
        { id: 'probe', type: 'http', name: 'App', environment: 'stage', owner: 'operator', url },
      ],
    },
  )
  act(add)
  advance('release')
  const release = (input: WithoutRef<ReleaseCommand>) =>
    store.atomic(() => releaseCommand(ctx(), { ...ref(read()), ...input }))
  release({
    type: 'release.plan',
    environment: 'stage',
    artifact: 'v2',
    fallback: 'v1',
    strategy: 'test',
  })
  release({ type: 'release.decide', outcome: 'approve', reason: 'approved' })
  release({ type: 'release.dispatch' })
  release({
    type: 'release.receipt',
    attempt: read().releases.at(-1)!.attempts.at(-1)!.id,
    success: true,
    evidence: 'manual',
  })
  assert.deepEqual(review().rows[0]!.risks, ['observation'])
  const prior = finish('backlog')
  tick(1000)
  await new Probes().run(ctx('operator'), config, 'probe')
  assert.deepEqual(review().rows[0]!.risks, [])
  assert.throws(() => act(prior), /交付进展/)
  assert.equal(review().plan.delivered, 0)
  release({ type: 'release.close', evidence: 'verified' })
  const archive = readEvidence(ctx(), id)
  assert.equal(review().plan.delivered, 1)
  assert.throws(
    () =>
      act({
        type: 'iteration.move',
        ...ref(current()),
        item: ref(read()),
        destination: 'backlog',
        reason: 'skip',
      }),
    /已交付/,
  )
  assert.throws(() => act(finish('backlog')), /去向/)
  act(finish())
  assert.equal(review().closed?.destination, undefined)
  assert.equal(review().plan.delivered, 1)
  assert.deepEqual(readEvidence(ctx(), id), archive)
})
test('scope limits are enforced before writes and a bulk rollover cannot overfill another plan', (t) => {
  const { act, next, add, ctx, finish, read, store } = setup(t)
  const target = next()
  const items = store.atomic(() =>
    Array.from({ length: maxIterationScope }, (_, n) => ({
      id: store.insert('ONE', 'requirement', read(), 'ONE-' + (n + 2)).id,
      version: 1,
    })),
  )
  act({ ...add, ...target, items })
  act(add)
  assert.throws(() => act(finish({ id: target.id, version: 2 })), /空间/)
  assert.equal(iterationDetails(ctx(), target.id).plan.total, maxIterationScope)
  assert.throws(() => command.parse({ ...add, items: [...items, ...add.items] }))
  for (let i = 2; i < maxOpenIterations; i++)
    act({ ...create, value: { ...value, name: 'plan-' + i } })
  assert.throws(() => act({ ...create, value: { ...value, name: 'Too many' } }), /上限/)
  const first = iterationPage(ctx(), { offset: 0, status: 'open' })
  const rest = iterationPage(ctx(), { offset: first.items.length, status: 'open' })
  assert.equal(first.total, maxOpenIterations)
  assert.equal(first.items.length + rest.items.length, first.total)
  act(finish('backlog'))
  act({ ...create, value: { ...value, name: 'More' } })
})
test('cold restart preserves closed state, open membership and idempotency without a schema change', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'vo-planning-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'schedule.sqlite')
  const { project, member } = fixture(t)
  const run = (store: Store, input: unknown, key: string = randomUUID()) =>
    executeCommand({ store, project, member: member('admin') }, new Runs(store), key, input)
  const store = new Store(file, () => fixed)
  const initial = store.db.prepare('PRAGMA user_version').get()?.user_version
  const key = randomUUID()
  const first = run(store, create, key)
  const next = run(store, { ...create, value: { ...value, end: '2028-03-05', name: 'Later' } })
  const work = run(store, { type: 'requirement.create', value: sampleBrief, items: [] })
  run(store, { type: 'iteration.add', ...first, items: [{ id: work.id, version: work.version }] })
  const report = iterationDetails({ store, project, member: member('viewer') }, first.id)
  run(store, {
    type: 'iteration.close',
    ...ref(report.plan),
    snapshot: report.snapshot,
    destination: next,
    reason: 'carry',
  })
  store.close()
  const restored = new Store(file, () => fixed)
  t.after(() => restored.close())
  assert.deepEqual(run(restored, create, key), first)
  assert.equal(restored.db.prepare('PRAGMA user_version').get()?.user_version, initial)
  assert.equal(restored.get('ONE', 'iteration', first.id).status, 'closed')
  assert.deepEqual(restored.get('ONE', 'iteration', next.id).items, [work.id])
})

test('an expired plan accepts rescheduling, but a stale add cannot bypass the expiry check', (t) => {
  const { act, tick, add, plan, review } = setup(t)
  tick(86400000)
  assert.throws(() => act(add), /已过结束日期/)
  assert.equal(review().rows.length, 0)
  const updated = act({ type: 'iteration.update', ...plan, value: { ...value, end: '2028-03-05' } })
  act({ ...add, ...updated })
  assert.equal(review().rows.length, 1)
})
