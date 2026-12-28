import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { dependencies, releasePlan } from './dependency-fixture.ts'
import { acceptingProbe } from './release-fixture.ts'
import { loopback } from './fixtures.ts'
import { assertPrerequisitesDelivered } from '../apps/server/dependencies.ts'
import { Pipelines, confirm } from '../apps/server/releases.ts'
import { resourceRevision } from '../apps/server/probes.ts'
import { notifications } from '../apps/server/notifications.ts'

const approve = { type: 'release.decide', outcome: 'approve', reason: 'Verified' }
const dispatch = { type: 'release.dispatch' }

test('a newly linked prerequisite blocks stale plans without invalidating earlier work, reviews or release rework', (t) => {
  const { id, advance, read, post, ref, release, create, add, remove, withdraw, restore } =
    dependencies(t)
  const upstream = create()
  const upstream2 = create()
  post(add(id, upstream))
  advance('release')
  const before = read()
  const stalePlan = { ...releasePlan, ...ref(id) }
  const blocked = () => assert.throws(() => post(stalePlan, 'operator'), /等待前置需求 ONE-2/)
  blocked()
  withdraw(upstream)
  blocked()
  restore(upstream)
  blocked()
  assert.deepEqual(read(), before)
  release({ type: 'release.rework', reason: 'Revisit' }, 'reviewer')
  assert.equal(read().stage, 'development')
  advance('release')
  assert.throws(() => release(releasePlan), /等待前置需求/)
  const link = post(add(id, upstream2))
  post(remove(link.id))
  assert.throws(() => release(releasePlan), /等待前置需求/)
})

test('rejecting an unsent release allows corrections, and a new link still gates the next proposal', (t) => {
  const { id, advance, read, post, ref, release, create, add, remove, withdraw } = dependencies(t)
  const upstream = create()
  advance('release')
  const stale = add(id, upstream)
  release(releasePlan)
  assert.throws(() => post(stale), /已更新/)
  assert.throws(() => post(add(id, upstream)), /发布计划/)
  release({ ...approve, outcome: 'return' }, 'reviewer')
  const prior = read()
  const open = { ...ref(id), ...releasePlan }
  const key = randomUUID()
  const link = post(add(id, upstream))
  assert.deepEqual(read(), prior)
  assert.throws(() => post(open, 'operator', key), /前置需求/)
  assert.throws(() => post(open, 'developer', key), /前置需求/)
  withdraw(upstream)
  assert.throws(() => post(open, 'operator', key), /前置需求/)
  post(remove(link.id))
  const saved = post(open, 'operator', key)
  assert.deepEqual(post(open, 'operator', key), saved)
  assert.equal(read().releases.length, 2)
  assert.equal(read().releases.at(-1)?.state, 'requested')
})

test('only done resolves a prerequisite, with no automatic changes to downstream or its lineage', (t) => {
  const {
    id,
    ctx,
    advance,
    post,
    release,
    read,
    create,
    add,
    remove,
    tick,
    member,
    store,
    project,
    readItem,
  } = dependencies(t)
  const downstream = create()
  const before = readItem(downstream)
  const ready = () => assertPrerequisitesDelivered(ctx(), downstream)
  const link = post(add(downstream, id))
  advance('release')
  release(releasePlan)
  release(approve, 'reviewer')
  release(dispatch)
  assert.throws(ready, /前置需求/)
  const attempt = read().releases[0]!.attempts[0]!.id
  release({ type: 'release.receipt', attempt, success: true, evidence: 'Deployed' })
  assert.equal(read().stage, 'observation')
  assert.throws(ready, /前置需求/)
  const old = remove(link.id)
  tick()
  store.atomic(() =>
    store.insert('ONE', 'probe', {
      requirement: id,
      attempt,
      resource: 'probe',
      startedAt: store.now(),
      resourceRevision: resourceRevision(project.resources[0]!),
      summary: 'Healthy',
      status: 'healthy',
      checkedBy: member('operator'),
      latencyMs: 12,
    }),
  )
  release({ type: 'release.close', evidence: 'Verified' })
  ready()
  assert.equal(read().stage, 'done')
  assert.deepEqual(readItem(downstream), before)
  assert.equal(store.get('ONE', 'dependency', link.id).status, 'linked')
  assert.throws(() => post(old), /已更新/)
  assert.throws(() => post(remove(link.id)), /已交付/)
  assert.throws(() => post(add(create(), id)), /已交付/)
  assert.throws(() => post(add(id, downstream)), /发布计划/)
})

test('production approvals, queued attempts, retries and emergency rollback cannot gain prerequisites or be interrupted', async (t) => {
  const sent: string[] = []
  const url = await loopback(t, async (req, res) => {
    const chunks: Buffer[] = []
    for await (const part of req) chunks.push(part)
    sent.push(JSON.parse(Buffer.concat(chunks).toString()).data.artifact)
    res.writeHead(202).end()
  })
  const { config, project, store, id, advance, post, release, read, create, add, remove, ctx } =
    dependencies(t, {
      resources: [acceptingProbe(url + '/ready')],
      environments: [
        {
          id: 'stage',
          name: 'Production',
          production: true,
          checks: ['probe'],
          delivery: 'webhook',
          url,
          signingKey: 'SIGN',
          receiptKey: 'RECEIPT',
        },
      ],
    })
  const pipelines = new Pipelines(config, store)
  const future = create()
  const a = create(),
    b = create()
  const current = () => read().releases.at(-1)!
  const attempt = () => current().attempts.at(-1)!
  const locked = () => {
    const before = read()
    assert.throws(() => post(add(id, future)), /发布计划/)
    assert.deepEqual(read(), before)
  }
  const receipt = (success: boolean, artifact = releasePlan.artifact) =>
    confirm(store, project, 'stage', {
      requirement: id,
      attempt: attempt().id,
      artifact,
      success,
      evidence: 'Pipeline',
    })
  advance('release')
  release(releasePlan)
  release(approve, 'reviewer')
  locked()
  const approved = read()
  const first = post(add(a, id))
  assert.deepEqual(read(), approved)
  release(dispatch)
  assert.equal(attempt().state, 'pending')
  locked()
  const queued = read()
  post(add(b, id))
  post(remove(first.id))
  assert.deepEqual(read(), queued)
  await pipelines.drain()
  assert.equal(attempt().state, 'waiting')
  locked()
  receipt(false)
  assert.equal(current().state, 'failed')
  locked()
  release(releasePlan)
  release(approve, 'reviewer')
  locked()
  release(dispatch)
  await pipelines.drain()
  receipt(true)
  assert.equal(read().stage, 'observation')
  locked()
  assert.throws(() => assertPrerequisitesDelivered(ctx(), b), /前置需求/)
  const rollback = () => release({ type: 'release.rollback', reason: 'Regression' })
  rollback()
  release(approve, 'reviewer')
  locked()
  release(dispatch)
  locked()
  await pipelines.drain()
  receipt(false, releasePlan.fallback)
  assert.equal(current().state, 'rollbackFailed')
  locked()
  rollback()
  release(approve, 'reviewer')
  release(dispatch)
  await pipelines.drain()
  receipt(true, releasePlan.fallback)
  assert.equal(current().state, 'rolledBack')
  assert.equal(read().stage, 'development')
  locked()
  assert.throws(() => assertPrerequisitesDelivered(ctx(), b), /前置需求/)
  assertPrerequisitesDelivered(ctx(), a)
  assert.deepEqual(sent, ['orders:v2', 'orders:v2', 'orders:v1', 'orders:v1'])
})

test('watchers receive both direction changes, without replacing the withdrawal alert for a paused project item', (t) => {
  const { id, ctx, create, post, add, remove, withdraw } = dependencies(t)
  const upstream = create()
  const list = () => notifications(ctx('viewer'), { kind: 'all', state: 'all', offset: 0 })
  for (const key of [id, upstream]) post({ type: 'favorite.set', id: key, active: true }, 'viewer')
  const link = post(add(id, upstream))
  assert.equal(list().unread, 2)
  assert.ok(
    list().items.every((row) => JSON.stringify(row.source).includes('requirement.dependencyAdd')),
  )
  withdraw(upstream)
  post(remove(link.id))
  assert.equal(list().unread, 2)
  assert.match(JSON.stringify(list().items), /requirement.withdraw/)
  assert.match(JSON.stringify(list().items), /requirement.dependencyRemove/)
})
