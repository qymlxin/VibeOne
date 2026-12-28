import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../apps/server/store.ts'
import { Runs } from '../apps/server/runs.ts'
import { detail, page, pageQuery, workspace } from '../apps/server/views.ts'
import { setFavorite } from '../apps/server/commands.ts'
import { triage } from '../apps/server/intake.ts'
import { ChatConnections } from '../apps/server/chat.ts'
import { notifications } from '../apps/server/notifications.ts'
import { metrics } from '../apps/server/metrics.ts'
import { flow } from '../apps/server/flow.ts'
import { availableWork } from '../apps/server/iteration-views.ts'
import { ownedWork } from '../apps/server/ownership.ts'
import { scenario, sampleBrief } from './fixtures.ts'
import type { Permission } from '../packages/contracts/model.ts'

test('withdrawn work stays searchable and linked without inflating active, review, scheduling or delivery counts', (t) => {
  const { store, ctx, id, read, advance, change, member, project } = scenario(
    t,
    {},
    () => '2028-01-15T12:00:00.000Z',
  )
  const value = { ...sampleBrief, due: '2028-01-13' }
  change({ type: 'requirement.update', value })
  advance('review')
  const runs = new Runs(store)
  const count = (role: Permission, scope: string, q = '') =>
    page(ctx(role), pageQuery.parse({ kind: 'requirement', scope, q, limit: 1 }))
  const notify = (role: Permission) =>
    notifications(ctx(role), { kind: 'all', state: 'all', offset: 0 })
  const stats = () => workspace(ctx('reviewer'), runs, new ChatConnections()).counts
  const report = (scope: string) => flow(ctx('product'), { scope }, false)
  const origin = read()
  const next = store.atomic(() =>
    triage(ctx('product'), {
      type: 'requirement.create',
      items: [],
      value: { ...sampleBrief, title: 'Different title', owner: 'admin' },
      follows: { id, version: origin.version, reason: 'New scope' },
    }),
  )
  setFavorite(ctx('viewer'), id, true)
  assert.equal(stats().reviews, 1)
  assert.equal(notify('reviewer').all, 1)
  assert.equal(notify('developer').all, 2)
  assert.equal(notify('product').all, 2)
  assert.equal(report('overdue').page.total, 1)
  const withdrawal = { actor: member('product'), at: store.now(), reason: 'Scope change' }
  store.atomic(() => {
    store.save('ONE', 'requirement', { ...read(), status: 'withdrawn', withdrawal })
    store.event('ONE', member('product'), {
      type: 'requirement.withdraw',
      subject: id,
      requirement: id,
      note: withdrawal.reason,
    })
    store.insert('TWO', 'requirement', { ...read(), title: 'Foreign' })
  })
  assert.equal(stats().reviews, 0)
  for (const role of ['reviewer', 'developer', 'product'] as const)
    assert.equal(notify(role).all, 0)
  assert.equal(count('viewer', 'active').total, 1)
  assert.equal(count('viewer', 'all').total, 2)
  assert.equal(count('viewer', 'following').total, 1)
  assert.equal(count('viewer', 'withdrawn').total, 1)
  assert.equal(count('viewer', 'linkable').total, 1)
  const data = count('viewer', 'withdrawn', id.toLowerCase())
  const entry = data.items[0]
  assert.ok(entry && 'stage' in entry)
  assert.equal(entry.id, id)
  assert.equal(entry.status, 'withdrawn')
  assert.equal(entry.stage, 'review')
  assert.ok(!JSON.stringify(data).includes('Scope change'))
  assert.equal(count('viewer', 'withdrawn', '订单').total, 1)
  assert.equal(count('viewer', 'withdrawn', 'Foreign').total, 0)
  for (const scope of ['active', 'linkable', 'mine', 'reviews', 'releases'])
    assert.equal(count('product', scope, id).total, 0)
  assert.equal(count('reviewer', 'reviews').total, 0)
  assert.equal(availableWork(ctx(), { q: id, offset: 0 }).total, 0)
  assert.equal(ownedWork(ctx(), { requirement: id }).total, 0)
  const source = detail(ctx('viewer'), id)
  assert.equal(source.item.status, 'withdrawn')
  assert.equal(source.item.stage, 'review')
  assert.equal(source.hasEvidence, false)
  assert.equal(source.item.withdrawal?.reason, 'Scope change')
  const relation = detail(ctx('viewer'), next.id).links.items[0]!
  assert.equal(relation.status, 'withdrawn')
  assert.equal(relation.stage, 'review')
  assert.equal(report('overdue').page.total, 0)
  assert.equal(report('backlog').page.total, 1)
  assert.equal(report('delivery').page.total, 0)
  const scrape = metrics(store, project, runs)
  assert.match(scrape, /^vibeone_withdrawn_requirements 1$/m)
  assert.match(scrape, /^vibeone_requirements\{stage="review"\} 0$/m)
  assert.match(scrape, /^vibeone_requirements\{stage="done"\} 0$/m)
  const watcher = notify('viewer')
  assert.equal(watcher.unread, 1)
  assert.equal(watcher.items[0]?.source.kind, 'following')
  assert.match(JSON.stringify(watcher.items[0]?.source), /requirement.withdraw/)
  store.atomic(() =>
    store.event('ONE', member('operator'), {
      type: 'incident.resolve',
      subject: '007',
      requirement: id,
      note: 'Later update',
    }),
  )
  assert.deepEqual(notify('viewer'), watcher)
})

test('an older watch trigger is replaced at startup without losing existing reads', (t) => {
  const { read, member, ctx } = scenario(t)
  const root = mkdtempSync(join(tmpdir(), 'vo-planning-watch-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const file = join(root, 'workspace.sqlite')
  const first = new Store(file)
  const { id } = read()
  try {
    first.atomic(() => {
      first.insert('ONE', 'requirement', read(), id)
      setFavorite({ ...ctx('viewer'), store: first }, id, true)
      first.event('ONE', member('product'), {
        type: 'requirement.ask',
        subject: id,
        requirement: id,
        note: 'Question',
      })
      first.db
        .exec(`INSERT INTO notification_reads SELECT id,project,recipient,0 FROM notification_topics WHERE recipient='viewer';
        DROP TRIGGER notification_follow;
        CREATE TRIGGER notification_follow AFTER INSERT ON audit BEGIN SELECT RAISE(ABORT,'old trigger'); END;`)
    })
  } finally {
    first.close()
  }
  const store = new Store(file)
  t.after(() => store.close())
  const list = () =>
    notifications({ ...ctx('viewer'), store }, { kind: 'all', state: 'all', offset: 0 })
  assert.equal(list().items[0]?.read, true)
  store.atomic(() => {
    store.save('ONE', 'requirement', {
      ...read(),
      status: 'withdrawn',
      withdrawal: { at: store.now(), reason: 'Pause', actor: member('product') },
    })
    store.event('ONE', member('product'), {
      type: 'requirement.withdraw',
      subject: id,
      requirement: id,
      note: 'Pause',
    })
    store.event('ONE', member('operator'), {
      type: 'reply.received',
      subject: 'inbound',
      requirement: id,
      note: 'Other',
    })
  })
  assert.equal(list().unread, 1)
  assert.match(JSON.stringify(list().items[0]?.source), /requirement.withdraw/)
})
