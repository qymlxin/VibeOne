import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { executeCommand } from '../apps/server/commands.ts'
import { Runs } from '../apps/server/runs.ts'
import { NotificationIndex } from '../apps/server/notification-index.ts'
import { notifications, notificationSummary } from '../apps/server/notifications.ts'
import {
  notificationQuery,
  notificationPage,
  type NotificationPage,
} from '../packages/contracts/notifications.ts'
import type { Permission } from '../packages/contracts/model.ts'
import { fixture } from './fixtures.ts'
const tomorrow = '2026-12-30'
const action = { title: 'Private action', owner: 'developer', due: tomorrow }
const review = {
  type: 'incident.review',
  impact: 'Private impact',
  causeStatus: 'confirmed',
  cause: 'Private facts',
  recovery: 'Private recovery',
  actions: [action],
}
const resolved = { type: 'incident.resolve', resolution: 'Private recovery' }
function sample(t: TestContext) {
  let now = '2026-12-29T22:00:00.000Z'
  const { store, project, member } = fixture(t, {}, () => now)
  const ctx = (role: Permission) => ({ store, project, member: member(role) })
  const runs = new Runs(store)
  const send = (data: object, as: Permission = 'operator') =>
    executeCommand(ctx(as), runs, randomUUID(), data)
  const create = () =>
    send({
      type: 'incident.report',
      severity: 'critical',
      detail: 'Private field',
      title: 'Image timeout',
    })
  const { id } = create()
  const change = (data: object, as?: Permission) =>
    send({ ...data, id, version: store.get('ONE', 'incident', id).version }, as)
  const list = (as: Permission, offset = 0) =>
    notificationPage.parse(
      notifications(ctx(as), notificationQuery.parse({ kind: 'incident', offset })),
    )
  const summary = (as: Permission) => notificationSummary(ctx(as)).unread
  function mark(as: Permission, observed: NotificationPage = list(as), single = true) {
    const { through, stamp, today } = observed
    return send(
      {
        type: single ? 'notification.read' : 'notification.readAll',
        ...(single ? { id: observed.items[0]!.id } : {}),
        through,
        stamp,
        today,
      },
      as,
    )
  }
  const update = (kind: string, number = 1, extra: object = {}) =>
    change(
      {
        type: 'incident.action',
        note: 'Private reasoning',
        action: 'A-' + number,
        change: { kind, ...extra },
      },
      kind === 'report' ? 'developer' : 'operator',
    )
  const clock = (at: string) => (now = at + 'T00:00:00.000Z')
  return { id, store, project, member, change, summary, list, mark, clock, update, ctx, create }
}
test('role reminders respect private receipts and follow shift assignment, recovery and standalone incidents', (t) => {
  const { id, member, change, list, summary, mark, ctx } = sample(t)
  const claim = list('operator')
  assert.equal(claim.total, 1)
  assert.deepEqual(claim.items[0]?.source, { kind: 'incident', event: 'claim', incident: id })
  assert.equal(claim.items[0]?.requirement, undefined)
  assert.equal(claim.items[0]?.title, 'Image timeout')
  assert.equal(summary('viewer'), 0)
  assert.equal(summary('developer'), 0)
  assert.equal(summary('admin'), 1)
  mark('operator')
  assert.equal(summary('operator'), 0)
  assert.equal(summary('admin'), 1)
  change({ type: 'incident.acknowledge' })
  assert.equal(summary('admin'), 0)
  change({ type: 'incident.handover', to: 'admin', note: 'Private shift' })
  assert.equal(summary('operator'), 0)
  assert.equal(summary('admin'), 1)
  const handoff = list('admin')
  assert.deepEqual(handoff.items[0]?.source, { kind: 'incident', event: 'handover', incident: id })
  member('admin').roles = ['developer']
  assert.equal(summary('admin'), 0)
  assert.throws(() => mark('admin', handoff), { statusCode: 409 })
  member('admin').roles = ['admin']
  mark('admin')
  change({ type: 'incident.log', kind: 'verification', note: 'Private note' })
  assert.equal(summary('admin'), 0)
  change(resolved)
  assert.equal(summary('admin'), 1)
  assert.equal(summary('operator'), 1)
  assert.throws(() => mark('admin', handoff), { statusCode: 404 })
  const restored = list('operator')
  assert.deepEqual(restored.items[0]?.source, { kind: 'incident', event: 'review', incident: id })
  const other = { ...ctx('admin'), project: { ...ctx('admin').project, id: 'TWO' } }
  assert.equal(notificationSummary(other).unread, 0)
  assert.doesNotMatch(JSON.stringify(restored), /Private|developer|operator|admin/)
  change({ ...review, actions: [], noAction: 'Private reason' })
  assert.equal(summary('operator'), 0)
})
test('correction owners get a notice on assignment, again when due and once overdue without clearing future phases', (t) => {
  const { clock, change, member, summary, list, mark } = sample(t)
  change(resolved)
  change(review)
  const first = list('developer')
  assert.equal(first.items[0]?.at, '2026-12-29T22:00:00.000Z')
  assert.equal(summary('developer'), 1)
  member('developer').roles = ['viewer']
  assert.equal(summary('developer'), 0)
  assert.throws(() => mark('developer', first), { statusCode: 409 })
  member('developer').roles = ['developer']
  mark('developer', first)
  assert.equal(summary('developer'), 0)
  clock(tomorrow)
  mark('developer', first, false)
  const due = list('developer')
  assert.equal(due.unread, 1)
  assert.equal(due.items[0]?.at, tomorrow + 'T00:00:00.000Z')
  mark('developer', due)
  assert.equal(summary('developer'), 0)
  clock('2026-12-31')
  assert.equal(summary('developer'), 1)
  mark('developer', due, false)
  assert.equal(summary('developer'), 1)
  mark('developer')
  clock('2027-01-12')
  assert.equal(summary('developer'), 0)
  assert.equal(list('developer').items[0]?.at, '2026-12-31T00:00:00.000Z')
})
test('new evidence wakes operators and preserves assignee reads until a real change', (t) => {
  const { change, summary, list, mark, update } = sample(t)
  change(resolved)
  change({ ...review, actions: [action, { ...action, title: 'Other' }] })
  const old = list('developer')
  assert.equal(old.total, 1)
  assert.equal(summary('operator'), 0)
  mark('developer')
  update('report')
  assert.equal(summary('developer'), 0)
  assert.equal(summary('operator'), 1)
  mark('operator')
  update('report')
  assert.equal(summary('operator'), 1)
  assert.doesNotMatch(JSON.stringify(list('operator')), /Private|developer|operator/)
  update('verify')
  assert.equal(summary('operator'), 0)
  assert.equal(summary('developer'), 0)
  assert.equal(list('developer').items[0]?.id, old.items[0]?.id)
  update('reopen')
  assert.equal(summary('developer'), 1)
  mark('developer')
  update('assign', 1, { owner: 'product', due: tomorrow })
  assert.equal(summary('product'), 1)
  assert.equal(summary('developer'), 0)
  assert.doesNotMatch(JSON.stringify(list('product')), /Private|developer|operator/)
  update('assign', 2, { owner: 'developer', due: '2026-12-31' })
  mark('developer', old, false)
  assert.equal(summary('developer'), 1)
  update('waive', 2)
  assert.equal(summary('developer'), 0)
  update('verify', 1)
  assert.equal(summary('product'), 0)
})
test('startup rebuilds missing projection entries across pages and retains unrelated private read states', (t) => {
  const { store, change, list, mark, summary, create } = sample(t)
  change(resolved)
  change(review)
  for (let n = 0; n < 22; n++) create()
  mark('operator')
  const before = list('operator')
  assert.equal(before.total, 22)
  assert.equal(list('operator', 20).items.length, 2)
  store.db.exec(
    "DELETE FROM notification_topics WHERE recipient='developer';DELETE FROM notification_versions WHERE requirement IN(SELECT '@incident/'||id FROM records WHERE kind='incident' AND status='resolved')",
  )
  store.atomic(() => new NotificationIndex(store.db))
  assert.equal(summary('developer'), 1)
  assert.deepEqual(list('operator'), before)
  mark('developer')
  store.atomic(() => new NotificationIndex(store.db))
  assert.equal(summary('developer'), 0)
  assert.deepEqual(list('operator'), before)
})
