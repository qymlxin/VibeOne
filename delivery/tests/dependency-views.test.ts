import test from 'node:test'
import assert from 'node:assert/strict'
import { dependencies, releasePlan } from './dependency-fixture.ts'
import { testKey, sampleBrief } from './fixtures.ts'
import {
  dependencyPage,
  dependencyGroup,
  dependencyQuery,
} from '../apps/server/dependency-views.ts'
import { detail, page, pageQuery } from '../apps/server/views.ts'
import { flow } from '../apps/server/flow.ts'
import { createServer } from '../apps/server/server.ts'
import { iterationDetails } from '../apps/server/iteration-views.ts'
import { iterationReport } from '../packages/contracts/iterations.ts'
import { dependencyPageSize, maxDependencyLinks } from '../packages/contracts/dependencies.ts'
import type { Head, Page } from '../packages/contracts/views.ts'

test('active pool counts both directions, filters once before pagination and preserves paused links in detail', (t) => {
  const { id, create, post, add, withdraw, restore, readItem, ctx, store, project, revision } =
    dependencies(t)
  const b = create('Service accounts'),
    c = create('Approval settings'),
    d = create('Unrelated')
  const ab = post(add(id, b))
  const bc = post(add(b, c))
  const active = (q = '', offset = 0, limit = 40, scope = 'dependencies') =>
    page(
      ctx('viewer'),
      pageQuery.parse({ kind: 'requirement', scope, q, offset, limit }),
    ) as Page<Head>
  const report = () => flow(ctx('product'), { scope: 'blocked' }, false)
  const list = () => active().items.map((x) => [x.id, x.dependencies])
  assert.deepEqual(list(), [
    [c, { waiting: 0, blocking: 1 }],
    [b, { waiting: 1, blocking: 1 }],
    [id, { waiting: 1, blocking: 0 }],
  ])
  assert.equal(active('', 1, 1).total, 3)
  assert.equal(active('', 1, 1).items[0]?.id, b)
  assert.equal(active('ACCOUNTS').total, 1)
  assert.equal(active('one-4').total, 0)
  assert.equal(active(d, 0, 1, 'active').items[0]?.dependencies, undefined)
  assert.equal(report().page.total, 0)
  assert.throws(() => pageQuery.parse({ kind: 'intake', scope: 'dependencies' }))
  const group = () => detail(ctx('viewer'), b).dependencies
  assert.equal(group().revision, revision(b))
  assert.equal(group().waiting[0]?.id, bc.id)
  assert.equal(group().blocking[0]?.id, ab.id)
  assert.equal(group().waiting[0]?.peer.id, c)
  assert.equal(group().blocking[0]?.peer.id, id)
  assert.equal(group().history, 0)
  withdraw(b)
  assert.deepEqual(list(), [[id, { waiting: 1, blocking: 0 }]])
  assert.equal(active(b, 0, 1, 'withdrawn').items[0]?.dependencies, undefined)
  assert.equal(group().waiting.length, 1)
  assert.equal(group().blocking.length, 1)
  const warning = dependencyGroup(ctx(), id).waiting[0]!
  assert.deepEqual(warning.peer, {
    id: b,
    title: 'Service accounts',
    ownerName: 'product',
    stage: 'definition',
    status: 'withdrawn',
    version: 2,
  })
  assert.equal(warning.upstreamVersion, 1)
  assert.equal(dependencyGroup(ctx(), c).blocking[0]?.peer.status, 'withdrawn')
  restore(b)
  assert.equal(active().total, 3)
  project.members.find((m) => m.id === 'product')!.name = 'Current owner'
  assert.equal(group().waiting[0]?.actor.name, 'product')
  assert.equal(group().waiting[0]?.peer.ownerName, 'Current owner')
  store.atomic(() => store.save('ONE', 'requirement', { ...readItem(c), stage: 'done' }))
  assert.equal(active().total, 2)
  assert.equal(group().waiting.length, 0)
  assert.equal(group().history, 1)
  assert.equal(dependencyGroup(ctx(), c).history, 1)
  store.atomic(() => store.save('ONE', 'requirement', { ...readItem(b), stage: 'done' }))
  assert.equal(active().total, 0)
  assert.equal(group().history, 2)
  const history = dependencyPage(ctx(), b, { view: 'history', offset: 0 })
  assert.deepEqual(
    history.items.map((row) =>
      'direction' in row ? [row.direction, row.peer.id, row.removed] : null,
    ),
    [
      ['waiting', c, undefined],
      ['blocking', id, undefined],
    ],
  )
})

test('history paginates repeated decisions in both directions, preserving original and removal versions', (t) => {
  const { id, create, post, add, remove, ctx, withdraw, restore, tick } = dependencies(t)
  const other = create()
  const keys = []
  for (let i = 0; i < dependencyPageSize + 2; i++) {
    const edge = post(i % 2 ? add(id, other) : add(other, id))
    keys.unshift(edge.id)
    if (i === 0) {
      withdraw(other)
      restore(other)
    }
    tick()
    post(remove(edge.id), 'admin')
  }
  const view = (offset: number) => dependencyPage(ctx('viewer'), id, { view: 'history', offset })
  const first = view(0),
    next = view(dependencyPageSize)
  assert.equal(first.total, keys.length)
  assert.equal(first.items.length, dependencyPageSize)
  assert.equal(next.items.length, 2)
  assert.equal(view(keys.length).items.length, 0)
  const all = [...first.items, ...next.items]
  assert.deepEqual(
    all.map((e) => e.id),
    keys,
  )
  const last = all.at(-1)!
  assert.ok('direction' in last)
  assert.equal(last.direction, 'blocking')
  assert.equal(last.actor.id, 'product')
  assert.equal(last.removed?.actor.id, 'admin')
  assert.equal(last.downstreamVersion, 1)
  assert.equal(last.removed?.downstreamVersion, 3)
  assert.equal(last.peer.version, 3)
  assert.equal(last.reason, 'Require agreement')
  assert.equal(last.removed?.reason, 'Changed agreement')
  const current = post(add(id, other))
  const group = dependencyGroup(ctx(), id)
  assert.equal(group.history, keys.length)
  assert.equal(group.waiting[0]?.id, current.id)
  assert.equal(group.blocking.length, 0)
})

test('candidates exclude self, inactive, existing links and descendants through paused work with literal search', (t) => {
  const { id, create, post, add, ctx, withdraw, store, readItem, read, advance, release } =
    dependencies(t)
  const archived = create(),
    held = create(),
    direct = create(),
    downstream = create(),
    grandchild = create()
  post(add(id, direct))
  post(add(downstream, id))
  post(add(grandchild, downstream))
  withdraw(held)
  withdraw(downstream)
  store.atomic(() => {
    store.save('ONE', 'requirement', { ...readItem(archived), stage: 'done' })
    store.insert('TWO', 'requirement', { ...read(), title: 'Foreign peer' }, 'TWO-1')
  })
  const keys = Array.from({ length: dependencyPageSize + 1 }, (_, i) => create('My candidate ' + i))
  const view = (offset = 0, q = '') =>
    dependencyPage(ctx('product'), id, { view: 'candidates', offset, q })
  assert.equal(view().total, keys.length)
  assert.deepEqual(
    [...view().items, ...view(dependencyPageSize).items].map((row) => row.id),
    keys.reverse(),
  )
  assert.equal(view(0, 'CaNdIDate 0').total, 1)
  assert.equal(view(0, 'one-99').total, 0)
  assert.equal(view(0, "%' or 1=1").total, 0)
  assert.equal(view(0, keys[0]!.toLowerCase()).items[0]?.id, keys[0])
  assert.throws(
    () => dependencyPage(ctx(), held, { view: 'candidates', offset: 0, q: '' }),
    /不能调整/,
  )
  assert.throws(
    () => dependencyPage(ctx(), archived, { view: 'candidates', offset: 0, q: '' }),
    /不能调整/,
  )
  const candidate = dependencyQuery.parse({ view: 'candidates' })
  for (const role of ['operator', 'developer', 'viewer', 'reviewer'] as const)
    assert.throws(() => dependencyPage(ctx(role), id, candidate), /权限/)
  const full = create()
  for (let i = 0; i < maxDependencyLinks; i++) post(add(full, create()))
  assert.throws(() => dependencyPage(ctx(), full, candidate), /上限/)
  const peak = create('Saturated peer')
  for (let i = 0; i < maxDependencyLinks; i++) post(add(create(), peak))
  assert.equal(view(0, 'Saturated peer').total, 0)
  advance('release')
  store.atomic(() => store.save('ONE', 'requirement', { ...readItem(direct), stage: 'done' }))
  release(releasePlan)
  assert.throws(() => view(), /不能调整/)
})

test('iteration snapshot detects a new prerequisite even at the same count and retains the reviewed IDs on closure', (t) => {
  const { id, create, post, add, remove, ref, ctx, store, readItem, withdraw } = dependencies(t)
  const a = create(),
    b = create(),
    c = create()
  const plan = post({
    type: 'iteration.create',
    value: { name: 'Sprint', goal: 'Ship', start: '2028-02-01', end: '2028-02-15' },
  })
  const assigned = post({ type: 'iteration.add', ...plan, items: [ref(id)] })
  const report = () =>
    iterationReport.parse(JSON.parse(JSON.stringify(iterationDetails(ctx('viewer'), plan.id))))
  const close = () => ({
    type: 'iteration.close',
    ...assigned,
    snapshot: report().snapshot,
    destination: 'backlog',
    reason: 'Reschedule unfinished work',
  })
  assert.equal(report().rows[0]?.waiting, undefined)
  const link = post(add(id, a))
  post(add(id, c))
  assert.deepEqual(report().rows[0]?.risks, ['prerequisite'])
  assert.deepEqual(report().rows[0]?.waiting, [a, c])
  const stale = close()
  post(remove(link.id))
  const next = post(add(id, b))
  assert.deepEqual(report().rows[0]?.waiting, [b, c])
  assert.throws(() => post(stale), /进展已变化/)
  withdraw(b)
  assert.deepEqual(report().rows[0]?.waiting, [b, c])
  post(close())
  const frozen = report()
  assert.equal(frozen.plan.status, 'closed')
  post(remove(next.id))
  store.atomic(() => store.save('ONE', 'requirement', { ...readItem(c), stage: 'done' }))
  assert.equal(dependencyGroup(ctx(), id).waiting.length, 0)
  assert.deepEqual(report(), frozen)
})

test('lineage and prerequisite decisions coexist and never share revisions or history', (t) => {
  const { id, advance, ref, post, add, remove, ctx, readItem } = dependencies(t)
  advance('review')
  const child = post({
    type: 'requirement.create',
    items: [],
    value: sampleBrief,
    follows: { ...ref(id), reason: 'Follow-up' },
  })
  const before = readItem(child.id)
  const origin = detail(ctx(), id).links
  assert.equal(origin.total, 1)
  assert.equal(dependencyGroup(ctx(), id).history, 0)
  const link = post(add(child.id, id))
  assert.deepEqual(detail(ctx(), id).links, origin)
  post(remove(link.id))
  assert.deepEqual(detail(ctx(), id).links, origin)
  assert.deepEqual(readItem(child.id), before)
  assert.equal(dependencyGroup(ctx(), id).history, 1)
})

test('HTTP history and candidate data are isolated, read-only for viewers and omit business content', async (t) => {
  const { id, post, add, remove, create, store, config, read } = dependencies(t)
  const upstream = create('Private service')
  const edge = post(add(id, upstream))
  post(remove(edge.id))
  const copy = store.get('ONE', 'dependency', edge.id)
  store.atomic(() => {
    store.insert('TWO', 'requirement', { ...read(), title: 'Foreign title' }, 'TWO-1')
    store.insert('TWO', 'requirement', { ...read(), title: 'Reused title' }, id)
    store.insert('TWO', 'dependency', { ...copy, upstream: 'TWO-1', reason: 'Foreign decision' })
    store.insert('TWO', 'dependency', {
      ...copy,
      upstream: 'TWO-1',
      reason: 'Foreign active',
      status: 'linked',
    })
  })
  const app = await createServer({ store, config, origin: 'https://work.internal' })
  t.after(() => app.close())
  const get = (path: string, token = 'USER_VIEWER') =>
    app.inject({
      url: '/api/projects/ONE/' + path,
      headers: { host: 'work.internal', authorization: 'Bearer ' + testKey(token) },
    })
  const endpoint = 'requirements/' + id + '/dependencies?'
  for (const query of [
    '',
    'view=links',
    'view=history&q=x',
    'view=history&offset=-1',
    'view=history&view=candidates',
    'view=history&extra=1',
    'view=candidates&q=' + 'a'.repeat(181),
  ])
    assert.equal((await get(endpoint + query)).statusCode, 400)
  assert.equal((await get(endpoint + 'view=history', 'RUNNER_KEY')).statusCode, 401)
  assert.equal((await get(endpoint + 'view=candidates')).statusCode, 403)
  assert.equal((await get('requirements/TWO-1/dependencies?view=history')).statusCode, 404)
  assert.equal(
    (await get('requirements/TWO-1/dependencies?view=candidates', 'USER_ADMIN')).statusCode,
    404,
  )
  const past = await get(endpoint + 'view=history')
  const choices = await get(endpoint + 'view=candidates', 'USER_PRODUCT')
  for (const response of [past, choices]) {
    assert.equal(response.statusCode, 200)
    assert.equal(response.headers['cache-control'], 'no-store')
    assert.equal(response.json().total, 1)
    assert.ok(!/Foreign|Reused|test-only|TWO-1/.test(response.body))
    assert.ok(!response.body.includes(sampleBrief.description))
  }
  assert.equal(past.json().items[0].peer.id, upstream)
  assert.equal(choices.json().items[0].id, upstream)
  assert.equal((await get('queue?kind=requirement&scope=dependencies')).json().total, 0)
  const selected = (await get('requirements/' + id)).json()
  assert.equal(selected.dependencies.history, 1)
  assert.equal(selected.dependencies.waiting.length, 0)
})
