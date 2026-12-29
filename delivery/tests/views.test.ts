import test from 'node:test'
import assert from 'node:assert/strict'
import { scenario, sampleBrief, sampleDesign, planTasks, testKey } from './fixtures.ts'
import { receive, triage } from '../apps/server/intake.ts'
import { Runs } from '../apps/server/runs.ts'
import { ChatConnections } from '../apps/server/chat.ts'
import { executeCommand } from '../apps/server/commands.ts'
import { detail, page, pageQuery, workspace } from '../apps/server/views.ts'

test('replayed commands return the first result but cannot apply different data', (t) => {
  const { ctx, store } = scenario(t)
  const runs = new Runs(store)
  const input = { type: 'requirement.create', value: sampleBrief, items: [] }
  const call = (raw: unknown) => executeCommand(ctx('product'), runs, 'req1', raw)
  const record = call(input)
  assert.deepEqual(call(input), record)
  assert.throws(() => call({ ...input, value: { ...sampleBrief, title: 'changed' } }), /请求编号/)
  assert.equal(store.count('ONE', 'requirement'), 2)
  const query = pageQuery.parse({ kind: 'requirement', q: '导出', limit: 1 })
  const result = page(ctx('viewer'), query)
  assert.equal(result.total, 2)
  assert.equal(result.items.length, 1)
  assert.equal(page(ctx(), pageQuery.parse({ kind: 'requirement', q: "' OR 1=1 --" })).total, 0)
})
test('queues, comments and scoped favorites share the same record and expose no private configuration', (t) => {
  const { ctx, store, id, advance } = scenario(t)
  const runs = new Runs(store),
    chats = new ChatConnections()
  const info = () => workspace(ctx('reviewer'), runs, chats)
  const overview = JSON.stringify(info())
  for (const value of [testKey('RUNNER_KEY'), 'GITHUB_KEY', 'https://api.example.org'])
    assert.ok(!overview.includes(value))
  assert.equal(info().counts.reviews, 0)
  advance('review')
  assert.equal(info().counts.reviews, 1)
  assert.equal(workspace(ctx('viewer'), runs, chats).counts.reviews, 0)
  const command = { id, type: 'comment.add', text: 'Need accessibility checks' }
  assert.throws(() => executeCommand(ctx('viewer'), runs, 'c1', command), /权限/)
  executeCommand(ctx('reviewer'), runs, 'c1', command)
  assert.equal(detail(ctx('developer'), id).comments[0]?.text, command.text)
  assert.equal(page(ctx(), pageQuery.parse({ kind: 'audit', q: 'accessibility' })).total, 1)
  executeCommand(ctx('viewer'), runs, 'f1', { type: 'favorite.set', id, active: true })
  const query = pageQuery.parse({ kind: 'requirement', scope: 'following' })
  assert.equal(page(ctx('viewer'), query).total, 1)
  assert.equal(page(ctx('admin'), query).total, 0)
})

test('delegation cannot give authors or task finishers approval authority or queue entries', (t) => {
  const { ctx, store, advance, read, change, project } = scenario(t, { separateReviews: true })
  const runs = new Runs(store)
  const chat = new ChatConnections()
  const assertEligibility = (admin: number, reviewer: number) => {
    for (const member of ['admin', 'reviewer'] as const) {
      const requests = member === 'admin' ? admin : reviewer
      const result = page(
        ctx(member),
        pageQuery.parse({ kind: 'requirement', scope: 'reviews', limit: 1 }),
      )
      assert.equal(result.total, requests)
      assert.equal(result.items.length, requests)
      assert.equal(workspace(ctx(member), runs, chat).counts.reviews, requests)
    }
  }
  const approval = { type: 'review.decide', outcome: 'approve', reason: 'reviewed' } as const
  advance('design')
  change({ type: 'design.save', value: sampleDesign }, 'admin')
  change({ type: 'task.import', items: planTasks, owner: 'developer' }, 'developer')
  change({ type: 'review.submit' }, 'developer')
  const submitted = read()
  assertEligibility(0, 1)
  assert.throws(() => change(approval, 'admin'), /其他成员/)
  assert.deepEqual(read(), submitted)
  change(approval, 'reviewer')
  change({ type: 'task.move', taskId: 'T-1', status: 'done', evidence: 'PR 70' }, 'admin')
  change({ type: 'task.move', taskId: 'T-2', status: 'done', evidence: 'PR 71' }, 'developer')
  change({ type: 'review.submit', evidence: 'PR 70,71' }, 'developer')
  assertEligibility(0, 1)
  assert.throws(() => change(approval, 'admin'), /其他成员/)
  change(approval, 'reviewer')
  assertEligibility(0, 1)
  assert.throws(() => change(approval, 'admin'), /其他成员/)
  project.separateReviews = false
  assertEligibility(1, 1)
  project.separateReviews = true
  change(
    { type: 'review.decide', outcome: 'return', reason: 'please recheck', reopened: ['T-1'] },
    'admin',
  )
  advance('codeReview')
  assertEligibility(1, 1)
})

test('personal queue derives identity, paginates after deduplication and tracks dependencies', (t) => {
  const { ctx, store, id, read, advance, change } = scenario(t)
  const runs = new Runs(store)
  const mine = (
    as: 'product' | 'developer' | 'admin' = 'developer',
    extra: Record<string, unknown> = {},
  ) => page(ctx(as), pageQuery.parse({ kind: 'requirement', scope: 'mine', ...extra }))
  assert.equal(mine().total, 0)
  assert.equal(mine('product').total, 1)
  assert.equal(mine('admin').total, 0)
  assert.throws(() => pageQuery.parse({ kind: 'requirement', scope: 'mine', member: 'developer' }))
  advance('review')
  assert.equal(mine().total, 1)
  assert.deepEqual((mine().items[0] as { assignment: unknown }).assignment, {
    owner: false,
    open: 2,
    ready: 0,
  })
  advance('development')
  assert.deepEqual((mine().items[0] as { assignment: unknown }).assignment, {
    owner: false,
    open: 2,
    ready: 1,
  })
  change({ type: 'task.move', taskId: 'T-1', status: 'done', evidence: '已交付' })
  assert.deepEqual((mine().items[0] as { assignment: unknown }).assignment, {
    owner: false,
    open: 1,
    ready: 1,
  })
  assert.equal(mine('developer', { q: 'xxx' }).total, 0)
  advance('release')
  assert.equal(mine().total, 0)
  assert.equal(mine('product').total, 1)
  store.atomic(() => store.save('ONE', 'requirement', { ...read(), stage: 'done' }))
  assert.equal(mine('product').total, 0)
  function add(title: string, priority: number, due?: string) {
    return executeCommand(ctx(), runs, title, {
      type: 'requirement.create',
      items: [],
      value: { ...sampleBrief, title, priority, due },
    }).id
  }
  const low = add('P1 early', 1, '2026-02-02')
  const undated = add('P0 undated', 0)
  const late = add('P0 late', 0, '2026-10-02')
  const early = add('P0 early', 0, '2026-05-14')
  const all = mine('product')
  assert.equal(all.total, 4)
  assert.ok(!JSON.stringify(all).includes('"tasks"'))
  assert.deepEqual(
    all.items.map((i) => ('id' in i ? i.id : null)),
    [early, late, undated, low],
  )
  assert.deepEqual(mine('product', { limit: 1, offset: 1 }).items, [all.items[1]])
  assert.equal(mine('product', { q: id }).total, 0)
})

test('source, triage state and text apply before counting and paging, including disconnected sources', (t) => {
  const { ctx, store } = scenario(t)
  function add(source: 'jira' | 'manual', id: number, p = 'ONE') {
    return receive(store, p, {
      source,
      author: 'Jira migration',
      text: '共同标题 ' + id,
      origin: 'SHOP-' + id,
      externalId: String(id),
    }).id
  }
  store.atomic(() => {
    for (let i = 1; i <= 44; i++) {
      add('jira', i)
      add('manual', i)
    }
    add('jira', 100, 'TWO')
    const hidden = add('jira', 45)
    triage(ctx('product'), { type: 'intake.dismiss', reason: 'duplicate', items: [hidden] })
  })
  const select = (extra: object = {}) =>
    page(
      ctx('viewer'),
      pageQuery.parse({
        kind: 'intake',
        scope: 'pending',
        source: 'jira',
        q: '共同标题',
        ...extra,
      }),
    )
  assert.equal(select().total, 44)
  assert.equal(select().items.length, 40)
  assert.equal(select({ offset: 40 }).items.length, 4)
  assert.ok(select().items.every((row) => 'source' in row && row.source === 'jira'))
  assert.equal(select({ scope: 'dismissed' }).total, 1)
  assert.equal(select({ scope: 'all' }).total, 45)
  assert.equal(select({ source: 'feishu' }).total, 0)
  assert.equal(select({ source: undefined }).total, 88)
  assert.equal(select({ source: 'manual', q: 'SHOP-44' }).total, 1)
  assert.equal(select({ q: 'SHOP-44' }).total, 1)
  assert.throws(() => select({ source: 'unknown' }))
  assert.throws(() => select({ kind: 'audit' }))
})
