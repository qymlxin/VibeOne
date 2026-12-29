import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { command } from '../packages/contracts/commands.ts'
import { maxDependencyLinks, maxDependencyGroup } from '../packages/contracts/dependencies.ts'
import { Store } from '../apps/server/store.ts'
import { Plugins } from '../apps/server/plugins.ts'
import { Runs } from '../apps/server/runs.ts'
import { executeCommand } from '../apps/server/commands.ts'
import { assertPrerequisitesDelivered, dependencyRevision } from '../apps/server/dependencies.ts'
import { dependencies } from './dependency-fixture.ts'

test('dependency commands require same-project endpoints and product access even on retry', (t) => {
  const { store, create, id, post, read, readItem, add, remove, member, revision, config, tick } =
    dependencies(t, {
      subscriptions: [
        {
          id: 'ext',
          name: 'Subscriber',
          events: ['requirement'],
          url: 'https://example.org/events',
          signingKey: 'SIGN',
        },
      ],
    })
  const other = create('Private title')
  const input = add(id, other)
  const prior = [read(), readItem(other)]
  store.atomic(() => store.insert('TWO', 'requirement', read(), 'TWO-1'))
  for (const fields of [
    { reason: '' },
    { reason: '  ' },
    { reason: 'a\nb' },
    { reason: 'a\u2029b' },
    { reason: 'x'.repeat(241) },
    { revision: -1 },
    { revision: undefined },
    { version: 0 },
    { upstream: { id: other } },
    { upstream: { ...input.upstream, title: 'bad' } },
    { relation: null },
    { project: 'ONE' },
  ])
    assert.equal(command.safeParse({ ...input, ...fields }).success, false)
  assert.throws(() => post({ ...input, id: 'TWO-1' }), /未找到/)
  assert.throws(() => post({ ...input, upstream: { id: 'TWO-1', version: 1 } }), /未找到/)
  assert.throws(() => post(add(id, id)), /自身/)
  const denied = ['developer', 'operator', 'viewer', 'reviewer'] as const
  for (const role of denied) assert.throws(() => post(input, role), /权限/)
  const key = randomUUID()
  new Plugins(config, store)
  const saved = post(input, 'product', key)
  assert.deepEqual(post(input, 'product', key), saved)
  assert.throws(() => post({ ...input, reason: 'Changed' }, 'product', key), /请求编号/)
  assert.throws(() => post(input), /依赖已更新/)
  assert.throws(() => post(add(id, other)), /已存在/)
  const relation = store.get('ONE', 'dependency', saved.id)
  assert.equal(relation.version, 1)
  assert.equal(relation.status, 'linked')
  assert.equal(relation.actor.id, 'product')
  assert.equal(relation.downstreamVersion, input.version)
  assert.equal(relation.upstreamVersion, input.upstream.version)
  assert.equal(relation.requirement, id)
  assert.equal(relation.upstream, other)
  const first = revision(id)
  assert.ok(first > 0 && revision(other) > first)
  const release = remove(saved.id)
  assert.ok(release.type === 'requirement.dependencyRemove')
  for (const fields of [
    { relation: null },
    { relation: { id: 'a', version: 1 } },
    { relation: { ...release.relation, version: 0 } },
  ])
    assert.equal(command.safeParse({ ...release, ...fields }).success, false)
  for (const role of denied) assert.throws(() => post(release, role), /权限/)
  assert.throws(() => post({ ...release, relation: { ...release.relation, version: 2 } }), /已更新/)
  assert.throws(
    () => post({ ...release, relation: { ...release.relation, id: randomUUID() } }),
    /未找到/,
  )
  assert.throws(
    () => post({ ...release, id: other, upstream: { id, version: 1 }, revision: revision(other) }),
    /关系已变化/,
  )
  member('product').roles = ['viewer']
  assert.throws(() => post(input, 'product', key), /权限/)
  tick()
  const removeKey = randomUUID()
  const removed = post(release, 'admin', removeKey)
  assert.deepEqual(post(release, 'admin', removeKey), removed)
  assert.throws(() => post(remove(saved.id), 'admin'), /关系已变化/)
  member('admin').roles = ['viewer']
  assert.throws(() => post(release, 'admin', removeKey), /权限/)
  assert.ok(revision(id) > first && revision(other) > revision(id))
  assert.deepEqual(store.get('ONE', 'dependency', saved.id), {
    ...relation,
    version: 2,
    status: 'removed',
    updatedAt: store.now(),
    removed: {
      actor: { id: 'admin', name: 'admin' },
      at: store.now(),
      reason: release.reason,
      downstreamVersion: 1,
      upstreamVersion: 1,
    },
  })
  assert.deepEqual([read(), readItem(other)], prior)
  for (const requirement of [id, other]) {
    const timeline = store.history('ONE', { requirement, limit: 2 })
    assert.deepEqual(
      timeline.map((e) => [e.subject, e.type]),
      [
        [saved.id, release.type],
        [saved.id, input.type],
      ],
    )
    assert.match(timeline[0]!.note, /ONE-1 v1.*ONE-2 v1.*Changed agreement/)
    assert.match(timeline[1]!.note, /Require agreement/)
  }
  const deliveries = store.list('ONE', 'delivery')
  assert.equal(deliveries.length, 4)
  assert.ok(deliveries.every((d) => d.event.note === '' && !d.event.actor.name))
  assert.ok(!JSON.stringify(deliveries).includes(input.reason))
  assert.ok(!JSON.stringify(deliveries).includes(release.reason))
  assert.ok(!JSON.stringify(deliveries).includes('Private title'))
  assert.equal(store.count('ONE', 'run'), 0)
})

test('endpoint revisions, graph revisions, and immutable relationship IDs survive ABA changes', (t) => {
  const { post, create, id, add, remove, withdraw, restore, store } = dependencies(t)
  const b = create(),
    c = create()
  const stale = add(id, b)
  withdraw(id)
  restore(id)
  assert.throws(() => post(stale), /内容已更新/)
  const next = add(id, b)
  withdraw(b)
  restore(b)
  assert.throws(() => post(next), /内容已更新/)
  const reverse = add(b, id)
  const edge = post(add(id, b))
  assert.throws(() => post(reverse), /依赖已更新/)
  assert.throws(() => post(add(b, id)), /循环/)
  const release = remove(edge.id)
  const another = post(add(id, c))
  assert.throws(() => post(release), /依赖已更新/)
  assert.throws(() => post({ ...remove(another.id), upstream: release.upstream }), /关系已变化/)
  post(remove(edge.id))
  const second = post(add(id, b))
  assert.notEqual(second.id, edge.id)
  assert.throws(() => post(remove(edge.id)), /关系已变化/)
  assert.equal(store.get('ONE', 'dependency', second.id).status, 'linked')
  assert.equal(store.get('ONE', 'dependency', edge.id).status, 'removed')
})

test('diamond graphs are valid, cycles through withdrawn nodes stay forbidden, removal remains explicit', (t) => {
  const { id: a, create, post, add, remove, withdraw, restore, ctx, store } = dependencies(t)
  const b = create(),
    c = create(),
    d = create()
  const ready = (id: string) => assertPrerequisitesDelivered(ctx(), id)
  const ab = post(add(a, b))
  post(add(b, c))
  const ad = post(add(a, d))
  post(add(d, c))
  assert.throws(() => post(add(c, a)), /循环/)
  assert.throws(() => ready(a), /前置需求/)
  ready(c)
  withdraw(b)
  withdraw(d)
  assert.throws(() => post(add(c, a)), /循环/)
  assert.throws(() => ready(a), /前置需求/)
  assert.throws(() => post(add(c, d)), /已撤回/)
  assert.throws(() => post(add(b, a)), /已撤回/)
  withdraw(a)
  assert.throws(() => post(remove(ab.id)), /已撤回/)
  restore(a)
  assert.throws(() => ready(a), /前置需求/)
  post(remove(ad.id))
  assert.throws(() => ready(a), /前置需求/)
  restore(b)
  assert.throws(() => post(add(c, a)), /循环/)
  assert.throws(() => ready(a), /前置需求/)
  withdraw(b)
  post(remove(ab.id))
  ready(a)
  restore(b)
  restore(d)
  ready(a)
  post(add(c, a))
  assert.equal(store.count('ONE', 'dependency', 'linked'), 3)
})

for (const direction of ['waiting', 'blocking'] as const)
  test(
    'unresolved ' + direction + ' fanout is bounded in both directions even during withdrawal',
    (t) => {
      const { create, id, post, add, withdraw, remove } = dependencies(t)
      const connect = (other: string) => (direction === 'waiting' ? add(id, other) : add(other, id))
      const peers = Array.from({ length: maxDependencyLinks }, () => create())
      const edges = peers.map((key) => post(connect(key)))
      withdraw(peers[0]!)
      const fresh = create()
      assert.throws(() => post(connect(fresh)), /上限/)
      post(remove(edges[1]!.id))
      post(connect(fresh))
    },
  )

test('a connected group is bounded independently of path direction and can split and reconnect', (t) => {
  const { create, post, add, remove } = dependencies(t)
  const nodes = Array.from({ length: maxDependencyGroup + 1 }, () => create())
  const edges = []
  for (let i = 1; i < maxDependencyGroup; i++) {
    const [left, right] = [nodes[i - 1]!, nodes[i]!]
    edges.push(post(i % 2 ? add(left, right) : add(right, left)))
  }
  const attach = () => add(nodes.at(-1)!, nodes[0]!)
  assert.throws(() => post(attach()), /超过 256/)
  const bridge = edges[Math.floor(maxDependencyGroup / 2)]!
  const prior = remove(bridge.id)
  post(prior)
  post(attach())
  assert.throws(() => post(add(prior.id, prior.upstream.id)), /超过 256/)
})

test('second timeline failure rolls back the entire relationship, audit, subscriptions and receipt', (t) => {
  const { id, create, add, post, store, revision, config } = dependencies(t, {
    subscriptions: [
      {
        id: 'ext',
        name: 'Subscriber',
        events: ['requirement'],
        url: 'https://example.org/events',
        signingKey: 'SIGN',
      },
    ],
  })
  const other = create()
  const key = randomUUID()
  const input = add(id, other)
  const before = store.history('ONE')
  new Plugins(config, store)
  store.db.exec(
    "CREATE TRIGGER rejectSecond BEFORE INSERT ON audit WHEN NEW.requirement='ONE-2' BEGIN SELECT RAISE(ABORT,'injected'); END",
  )
  assert.throws(() => post(input, 'product', key), /injected/)
  assert.deepEqual(store.history('ONE'), before)
  assert.equal(store.count('ONE', 'dependency'), 0)
  assert.equal(store.count('ONE', 'delivery'), 0)
  assert.equal(revision(id), 0)
  assert.equal(revision(other), 0)
  store.db.exec('DROP TRIGGER rejectSecond')
  post(input, 'product', key)
  assert.equal(store.count('ONE', 'dependency'), 1)
  assert.equal(store.count('ONE', 'delivery'), 2)
})

test('existing databases gain the indexes and replay changes after restart without touching work', (t) => {
  const { ctx, read, create, id, add, readItem } = dependencies(t)
  const other = create()
  const root = mkdtempSync(join(tmpdir(), 'vo-planning-dependencies-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const file = join(root, 'server.sqlite')
  const key = randomUUID()
  const input = add(id, other)
  const apply = (store: Store) =>
    executeCommand({ ...ctx('product'), store }, new Runs(store), key, input)
  const original = new Store(file)
  try {
    original.atomic(() => {
      original.insert('ONE', 'requirement', read(), id)
      original.insert('ONE', 'requirement', readItem(other), other)
    })
    original.db.exec(
      'DROP INDEX dependency_upstream;DROP INDEX dependency_pair;DROP INDEX dependency_changes;DROP INDEX dependency_history',
    )
  } finally {
    original.close()
  }
  const initial = new Store(file)
  let edge
  try {
    edge = apply(initial)
  } finally {
    initial.close()
  }
  const store = new Store(file)
  t.after(() => store.close())
  assert.deepEqual(apply(store), edge)
  const refreshed = { ...ctx('product'), store }
  const revision = dependencyRevision(refreshed, id)
  assert.ok(revision > 0)
  assert.throws(() => assertPrerequisitesDelivered(refreshed, id), /前置需求/)
  executeCommand(refreshed, new Runs(store), randomUUID(), {
    ...input,
    type: 'requirement.dependencyRemove',
    revision,
    relation: { id: edge.id, version: edge.version },
  })
  assert.deepEqual(apply(store), edge)
  assert.equal(store.get('ONE', 'dependency', edge.id).status, 'removed')
  assert.equal(store.get('ONE', 'requirement', id).version, 1)
  assert.equal(store.history('ONE').length, 4)
  assertPrerequisitesDelivered(refreshed, id)
})
