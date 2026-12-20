import { acceptingProbe } from './release-fixture.ts'
import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import {
  notificationPage,
  notificationQuery,
  type NotificationPage,
  type NotificationQuery,
} from '../packages/contracts/notifications.ts'
import type { Permission } from '../packages/contracts/model.ts'
import { ChatConnections } from '../apps/server/chat.ts'
import { createServer } from '../apps/server/server.ts'
import { Runs } from '../apps/server/runs.ts'
import { Store } from '../apps/server/store.ts'
import { executeCommand } from '../apps/server/commands.ts'
import { notifications, notificationSummary } from '../apps/server/notifications.ts'
import { workspace, page, pageQuery } from '../apps/server/views.ts'
import { scenario, sampleBrief, planTasks, sampleDesign, testKey } from './fixtures.ts'

function setup(t: TestContext, patch: Record<string, unknown> = {}) {
  let now = '2028-02-28T23:59:59.999Z'
  const app = scenario(t, patch, () => now)
  const { store, ctx } = app
  const runs = new Runs(store)
  const act = (as: Permission, payload: unknown, key: string = randomUUID()) =>
    executeCommand(ctx(as), runs, key, payload)
  const list = (as: Permission, filter: Partial<NotificationQuery> = {}) =>
    notificationPage.parse(notifications(ctx(as), notificationQuery.parse(filter)))
  const all = (as: Permission) => list(as)
  const badge = (as: Permission) =>
    workspace(ctx(as), runs, new ChatConnections()).counts.notifications
  return {
    ...app,
    act,
    list,
    all,
    badge,
    clock: (value: string) => {
      now = value
    },
  }
}
const ack = ({ stamp, today, through }: NotificationPage, id?: number) =>
  id === undefined
    ? { type: 'notification.readAll', stamp, today, through }
    : { type: 'notification.read', id, stamp, today, through }
const create = { type: 'requirement.create', value: sampleBrief, items: [] }
const release = {
  type: 'release.plan',
  environment: 'stage',
  artifact: 'shop:v2',
  fallback: 'shop:v1',
  strategy: 'batch',
}
test('a frozen view never acknowledges later work, even in the same millisecond across pages', (t) => {
  const { act, all, list, badge, store, ctx } = setup(t)
  for (let i = 0; i < 42; i++) act('product', create)
  const first = all('product')
  const second = list('product', { state: 'unread', kind: 'assignment', offset: 20 })
  const third = list('product', { offset: 40 })
  assert.equal(first.unread, 43)
  assert.equal(first.items.length, 20)
  assert.equal(second.items.length, 20)
  assert.equal(third.items.length, 3)
  assert.equal(new Set([...first.items, ...second.items, ...third.items].map((n) => n.id)).size, 43)
  const previous = notificationSummary(ctx('product')).revision
  const activity = store.history('ONE')
  const single = ack(second, second.items[2]!.id)
  const key = randomUUID()
  const receipt = act('product', single, key)
  assert.deepEqual(act('product', single, key), receipt)
  assert.throws(() => act('product', ack(first), key), /请求编号/)
  assert.deepEqual(store.history('ONE'), activity)
  assert.equal(badge('product'), 42)
  assert.notEqual(notificationSummary(ctx('product')).revision, previous)
  assert.equal(list('product', { state: 'unread', kind: 'assignment' }).total, 42)
  assert.equal(all('product').all, 43)
  const later = act('product', create)
  act('product', ack(first))
  const unread = list('product', { state: 'unread' })
  assert.equal(unread.items[0]?.requirement, later.id)
  assert.equal(unread.unread, 1)
  assert.equal(badge('product'), 1)
  assert.equal(list('product', { kind: 'review' }).total, 0)
  assert.throws(() => act('product', { ...ack(first), through: first.through + 1 }), /范围/)
  assert.throws(() => act('product', ack(first, later.id.length + first.through)), /范围/)
})
test('due day and overdue phases survive midnight, reordered reads and date corrections', (t) => {
  const { all, act, list, clock, change, badge } = setup(t)
  change({ type: 'requirement.update', value: { ...sampleBrief, due: '2028-02-29' } })
  const before = all('product')
  assert.equal(before.unread, 1)
  clock('2028-02-29T00:00:00.000Z')
  act('product', ack(before))
  const due = list('product', { state: 'unread' })
  assert.equal(due.total, 1)
  assert.equal(due.items[0]?.source.kind, 'deadline')
  assert.equal(due.items[0]?.at, '2028-02-29T00:00:00.000Z')
  act('product', ack(due))
  assert.equal(badge('product'), 0)
  clock('2028-03-01T00:00:00.000Z')
  act('product', ack(due, due.items[0]!.id))
  assert.equal(badge('product'), 1)
  const overdue = all('product')
  assert.equal(overdue.items[0]?.at, '2028-03-01T00:00:00.000Z')
  act('product', ack(overdue))
  act('product', ack(due))
  clock('2028-03-05T09:11:10.000Z')
  assert.equal(badge('product'), 0)
  change({ type: 'requirement.update', value: { ...sampleBrief, due: '2028-03-04' } })
  assert.equal(badge('product'), 1)
  change({ type: 'requirement.update', value: sampleBrief })
  assert.equal(badge('product'), 0)
  assert.equal(all('product').all, 1)
  change({
    type: 'requirement.update',
    value: { ...sampleBrief, due: '2028-03-04', owner: 'developer' },
  })
  assert.equal(all('product').all, 0)
  assert.equal(badge('developer'), 2)
})
test('shared questions have private receipts, shrink quietly, and renew on reopening', (t) => {
  const { change, all, act, badge, read } = setup(t)
  for (const question of ['Do we need delivery dates?', 'Which countries?'])
    change({ type: 'requirement.ask', question }, 'developer')
  assert.equal(badge('viewer'), 0)
  assert.equal(badge('reviewer'), 0)
  assert.equal(badge('admin'), 1)
  assert.equal(badge('product'), 2)
  const page = all('admin')
  assert.deepEqual(page.items[0]!.source, { kind: 'clarification', count: 2 })
  act('admin', ack(page))
  assert.equal(badge('admin'), 0)
  assert.equal(badge('product'), 2)
  const questionId = read().clarifications![0]!.id
  const answer = { type: 'requirement.answer' as const, questionId, note: 'Waiting for customer' }
  change({ ...answer, outcome: 'answered' }, 'product')
  assert.equal(badge('admin'), 0)
  change({ ...answer, outcome: 'reopened' }, 'product')
  assert.equal(badge('admin'), 1)
  act('admin', ack(page))
  assert.equal(badge('admin'), 1)
  assert.throws(() => act('admin', ack(page, page.items[0]!.id)), /无权|找到/)
  for (const question of read().clarifications!)
    change({ ...answer, questionId: question.id, outcome: 'excluded' }, 'product')
  assert.equal(all('admin').all, 0)
})
test('review reminders respect current permissions, approval separation and stage changes', (t) => {
  const { advance, change, act, ctx, project, list, read, id } = setup(t, { separateReviews: true })
  const decisions = (as: Permission) => list(as, { kind: 'review' })
  const parity = (admin: number, reviewer: number) => {
    for (const person of ['admin', 'reviewer', 'developer', 'viewer'] as const) {
      const expected = person === 'admin' ? admin : person === 'reviewer' ? reviewer : 0
      assert.equal(decisions(person).total, expected)
      assert.equal(
        page(ctx(person), pageQuery.parse({ kind: 'requirement', scope: 'reviews' })).total,
        expected,
      )
    }
  }
  advance('design')
  change({ type: 'design.save', value: sampleDesign }, 'admin')
  change({ type: 'task.import', items: planTasks, owner: 'developer' }, 'developer')
  change({ type: 'review.submit' }, 'developer')
  parity(0, 1)
  const initial = decisions('reviewer')
  act('reviewer', ack(initial))
  assert.equal(decisions('reviewer').items[0]?.read, true)
  assert.equal(read().stage, 'review')
  project.separateReviews = false
  parity(1, 1)
  assert.throws(() => act('reviewer', ack(initial)), /范围/)
  project.separateReviews = true
  const who = ctx('reviewer').member
  who.roles = ['viewer']
  assert.equal(decisions('reviewer').total, 0)
  assert.throws(() => act('reviewer', ack(initial)), /范围/)
  who.roles = ['reviewer']
  advance('development')
  parity(0, 0)
  change({ type: 'task.move', taskId: 'T-1', status: 'done', evidence: 'PR 100' }, 'admin')
  advance('codeReview')
  parity(0, 1)
  assert.equal(decisions('reviewer').unread, 1)
  act('reviewer', ack(decisions('reviewer')))
  advance('acceptance')
  parity(0, 1)
  assert.equal(decisions('reviewer').unread, 1)
  advance('release')
  parity(0, 0)
  const dispatch = (payload: unknown, person: Permission = 'admin') =>
    act(person, { ...(payload as object), id, version: read().version })
  dispatch(release)
  parity(0, 1)
  dispatch({ type: 'release.decide', outcome: 'approve', reason: 'go' }, 'reviewer')
  dispatch({ type: 'release.dispatch' })
  dispatch({
    type: 'release.receipt',
    attempt: read().releases.at(-1)!.attempts[0]!.id,
    success: true,
    evidence: 'ok',
  })
  parity(0, 0)
  dispatch({ type: 'release.rollback', reason: 'bad interaction' })
  parity(0, 1)
  assert.deepEqual(decisions('reviewer').items[0]?.source, {
    kind: 'review',
    stage: 'rollback',
    actor: 'admin',
  })
})
test('production approvals exclude applicants even when separate reviews are disabled', (t) => {
  const { advance, act, id, list, read } = setup(t, {
    resources: [acceptingProbe('https://shop.example/ready')],
    environments: [
      {
        id: 'stage',
        name: 'Live',
        production: true,
        checks: ['probe'],
        delivery: 'webhook',
        url: 'https://example.invalid/deploy',
        signingKey: 'SIGN',
        receiptKey: 'RECEIPT',
      },
    ],
  })
  advance('release')
  act('admin', { ...release, id, version: read().version })
  assert.equal(list('admin', { kind: 'review' }).total, 0)
  assert.equal(list('reviewer', { kind: 'review' }).total, 1)
})
test('following captures only the latest outside change after favoriting without exposing business content', (t) => {
  const { act, all, badge, id, store } = setup(t)
  const note = 'confidential business question'
  const comment = { type: 'comment.add', id, text: note }
  act('product', comment)
  const set = { type: 'favorite.set', id, active: true }
  act('viewer', set)
  act('product', set)
  assert.equal(badge('viewer'), 0)
  act('product', comment)
  const prior = all('viewer')
  assert.equal(prior.total, 1)
  assert.ok(!JSON.stringify(prior).includes(note))
  assert.deepEqual(prior.items[0]!.source, {
    kind: 'following',
    actor: 'product',
    event: 'comment.add',
    sequence: store.history('ONE')[0]!.seq,
  })
  assert.equal(all('product').total, 1)
  act('admin', comment)
  assert.equal(all('product').total, 2)
  act('viewer', ack(prior))
  assert.equal(badge('viewer'), 1)
  assert.equal(all('viewer').total, 1)
  act('viewer', { ...set, active: false })
  assert.equal(all('viewer').all, 0)
  act('viewer', set)
  assert.equal(all('viewer').all, 0)
})
test('same member or work key in a different project cannot consume or reveal another receipt', (t) => {
  const { ctx, store, act, all, read, change } = setup(t)
  change({ type: 'requirement.ask', question: 'Clarify deadline' }, 'developer')
  store.atomic(() =>
    store.insert('TWO', 'requirement', { ...read(), title: 'private TWO' }, read().id),
  )
  const base = ctx('product')
  const other = { ...base, project: { ...base.project, id: 'TWO' } }
  const second = () => notifications(other, notificationQuery.parse({}))
  const run = (payload: unknown) => executeCommand(other, new Runs(store), randomUUID(), payload)
  assert.throws(() => run(ack(all('product'))), /范围/)
  assert.throws(() => act('admin', ack(all('product'))), /范围/)
  assert.throws(() => run(ack(second(), all('product').items[0]!.id)), /找到/)
  assert.equal(second().unread, 2)
  assert.ok(!JSON.stringify(all('product')).includes('private TWO'))
  run(ack(second()))
  assert.equal(second().unread, 0)
  assert.equal(all('product').unread, 2)
  assert.equal(all('admin').unread, 1)
  const before = store.history('ONE')
  store.db.exec(
    "CREATE TRIGGER fail_read BEFORE INSERT ON requests BEGIN SELECT RAISE(ABORT, 'abort ack'); END",
  )
  assert.throws(() => act('product', ack(all('product'))), /abort ack/)
  assert.equal(all('product').unread, 2)
  assert.deepEqual(store.history('ONE'), before)
})
test('personal receipts survive reopening and do not alter the original requirement', (t) => {
  const { ctx, read } = setup(t)
  const root = mkdtempSync(join(tmpdir(), 'vo-planning-reads-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const path = join(root, 'app.sqlite')
  const saved = new Store(path)
  const copy = saved.atomic(() => saved.insert('ONE', 'requirement', read(), read().id))
  const project = { ...ctx('product'), store: saved }
  const view = notifications(project, notificationQuery.parse({}))
  executeCommand(project, new Runs(saved), randomUUID(), ack(view))
  saved.close()
  const reopened = new Store(path)
  t.after(() => reopened.close())
  const data = notifications({ ...project, store: reopened }, notificationQuery.parse({}))
  assert.equal(data.unread, 0)
  assert.equal(data.items[0]?.read, true)
  assert.deepEqual(reopened.get('ONE', 'requirement', read().id), copy)
})
test('HTTP uses current member identity and rejects invalid selectors, forged query scope and machine keys', async (t) => {
  const { config, store } = setup(t)
  const app = await createServer({ config, store, origin: 'https://example.internal' })
  t.after(() => app.close())
  const get = (query = '', ref = 'USER_PRODUCT') =>
    app.inject({
      url: '/api/projects/ONE/notifications' + query,
      headers: { host: 'example.internal', authorization: 'Bearer ' + testKey(ref) },
    })
  for (const invalid of [
    'member=admin',
    'state=read',
    'kind=task',
    'offset=-1',
    'kind=review&kind=all',
  ])
    assert.equal((await get('?' + invalid)).statusCode, 400)
  assert.equal((await get('', 'RUNNER_KEY')).statusCode, 401)
  assert.equal(notificationPage.parse((await get('', 'USER_VIEWER')).json()).unread, 0)
  const response = await get('?state=unread&kind=assignment&offset=0')
  assert.equal(response.statusCode, 200)
  assert.equal(notificationPage.parse(response.json()).items[0]!.title, sampleBrief.title)
})
test('late delivery reminders include task owners exactly once and clear with responsibility', (t) => {
  const { act, list, change, clock, advance } = setup(t)
  const duties = () => list('developer', { kind: 'deadline' })
  change({ type: 'requirement.update', value: { ...sampleBrief, due: '2028-02-29' } })
  advance('development')
  const extra = act('product', { ...create, value: { ...sampleBrief, owner: 'developer' } })
  const yesterday = list('developer')
  assert.equal(yesterday.items[0]?.requirement, extra.id)
  assert.equal(duties().total, 0)
  clock('2028-02-29T00:00:00.000Z')
  act('developer', ack(yesterday))
  const due = duties()
  assert.ok(due.items[0]!.id < yesterday.through)
  assert.equal(due.unread, 1)
  assert.deepEqual(due.items[0]?.source, { kind: 'deadline', due: '2028-02-29', tasks: 2 })
  act('developer', ack(due))
  change({ type: 'task.move', taskId: 'T-1', status: 'done', evidence: 'PR #32' }, 'developer')
  assert.equal(duties().items[0]?.read, true)
  advance('codeReview')
  assert.equal(duties().total, 0)
})
test('personal revisions change at UTC midnight even when all due-day notifications are still unread', (t) => {
  const { all, ctx, clock, change } = setup(t)
  change({ type: 'requirement.update', value: { ...sampleBrief, due: '2028-02-28' } })
  const before = all('product')
  assert.equal(before.revision, notificationSummary(ctx('product')).revision)
  clock('2028-02-29T00:00:00.000Z')
  const after = all('product')
  assert.equal(before.through, after.through)
  assert.equal(before.unread, after.unread)
  assert.notEqual(before.revision, after.revision)
  assert.equal(after.revision, notificationSummary(ctx('product')).revision)
})

test('design findings route to active participants and only their replies renew review requests', (t) => {
  const { change, advance, list, member, act, id, read } = setup(t, { separateReviews: true })
  advance('review')
  const open = {
    type: 'review.open',
    anchor: 'solution',
    note: 'Review detail stays on the requirement',
  } as const
  const found = (role: Permission) => list(role, { kind: 'finding' })
  const reviews = () => list('reviewer', { kind: 'review' })
  const reply = {
    type: 'review.respond',
    action: 'reply',
    finding: 'R-1',
    note: 'Please check this report',
  } as const
  const resolve = { ...reply, action: 'resolve' } as const
  act('reviewer', ack(reviews()))
  change(open, 'reviewer')
  const initial = found('product')
  assert.deepEqual(initial.items[0]!.source, { kind: 'finding', stage: 'review', count: 1 })
  assert.equal(found('developer').total, 1)
  assert.equal(found('operator').total, 0)
  assert.equal(found('reviewer').total, 0)
  assert.ok(!JSON.stringify(initial).includes(open.note))
  act('product', ack(initial))
  assert.equal(found('developer').items[0]!.read, false)
  member('developer').roles = ['viewer']
  assert.equal(found('developer').total, 0)
  member('developer').roles = ['developer', 'reviewer']
  assert.equal(list('developer', { kind: 'review' }).total, 0)
  change(reply, 'operator')
  assert.equal(reviews().items[0]!.read, true)
  change(reply, 'product')
  assert.equal(reviews().items[0]!.read, false)
  act('reviewer', ack(reviews()))
  change(reply, 'developer')
  assert.equal(reviews().items[0]!.read, false)
  assert.equal(found('product').items[0]!.read, true)
  change({ ...open, anchor: 'validation' }, 'reviewer')
  act('product', ack(initial))
  assert.equal(found('product').items[0]!.read, false)
  assert.deepEqual(found('product').items[0]!.source, {
    kind: 'finding',
    stage: 'review',
    count: 2,
  })
  act('product', ack(found('product')))
  change(resolve, 'reviewer')
  const partial = found('product').items[0]!
  assert.equal(partial.read, true)
  assert.deepEqual(partial.source, { kind: 'finding', stage: 'review', count: 1 })
  change({ ...reply, action: 'reopen' }, 'reviewer')
  assert.equal(found('product').items[0]!.read, false)
  const ref = () => ({ id, version: read().version })
  act('admin', {
    type: 'requirement.handover',
    assignments: [{ ...ref(), from: 'product' }],
    owner: 'operator',
    reason: 'Coverage',
  })
  assert.equal(found('product').total, 0)
  assert.equal(found('operator').total, 1)
  const before = found('developer')
  act('developer', ack(before))
  change({ type: 'review.decide', outcome: 'return', reason: 'Rework' }, 'reviewer')
  assert.equal(found('developer').items[0]!.read, true)
  assert.equal(reviews().total, 0)
  act('product', {
    type: 'requirement.withdraw',
    ...ref(),
    reason: 'Moved to backlog',
    iteration: null,
  })
  assert.equal(found('developer').total, 0)
  assert.equal(found('operator').total, 0)
  act('product', { type: 'requirement.restore', ...ref(), reason: 'Customer confirmed' })
  act('developer', ack(before))
  assert.equal(found('developer').items[0]!.read, false)
  change({ type: 'design.save', value: sampleDesign }, 'admin')
  change({ type: 'review.submit' }, 'admin')
  assert.equal(found('developer').total, 0)
  assert.equal(found('admin').total, 1)
  change(resolve, 'reviewer')
  change({ ...resolve, finding: 'R-2' }, 'reviewer')
  assert.equal(found('operator').total, 0)
  assert.equal(found('admin').total, 0)
})

test('code findings deduplicate owner and submitter even during a second development pass', (t) => {
  const { change, advance, list } = setup(t)
  change({ type: 'requirement.update', value: { ...sampleBrief, owner: 'developer' } })
  advance('codeReview')
  change({ type: 'review.open', anchor: 'change', note: 'Change report' }, 'reviewer')
  const found = () => list('developer', { kind: 'finding' }).items
  assert.equal(found().length, 1)
  assert.deepEqual(found()[0]!.source, { kind: 'finding', stage: 'codeReview', count: 1 })
  change(
    { type: 'review.decide', outcome: 'return', reason: 'Correct report', reopened: ['T-1'] },
    'reviewer',
  )
  assert.equal(found().length, 1)
})
