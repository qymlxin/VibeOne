import test from 'node:test'
import assert from 'node:assert/strict'
import { scenario, testKey, sampleBrief } from './fixtures.ts'
import { createServer } from '../apps/server/server.ts'
import {
  activeIteration,
  availableWork,
  iterationDetails,
  iterationPage,
} from '../apps/server/iteration-views.ts'
import {
  iterationBacklog,
  iterationDefinition,
  iterationList,
  iterationReport,
} from '../packages/contracts/iterations.ts'
import { iterationDays, iterationPageSize } from '../packages/contracts/iteration-limits.ts'
import { triage } from '../apps/server/intake.ts'

const plan = {
  name: 'Delivery',
  goal: 'Verify all acceptance items',
  start: '2028-02-25',
  end: '2028-02-29',
  status: 'open' as const,
}
test('calendar dates and milestone arithmetic stay independent of the browser timezone', () => {
  assert.equal(iterationDays('2028-02-28', '2028-03-01'), 2)
  assert.equal(iterationDays('2028-02-29', '2028-02-29'), 0)
  iterationDefinition.parse({ name: 'Milestone', goal: plan.goal, start: plan.end, end: plan.end })
  const { status: _, ...data } = plan
  for (const patch of [
    { name: '   ' },
    { name: 'split\nname' },
    { name: 'x'.repeat(81) },
    { goal: '\0' },
    { end: '2028-02-24' },
    { end: '2028-02-31' },
    { start: '0000-01-03' },
    { start: '2028-03-01' },
    { owner: 'no' },
  ])
    assert.throws(() => iterationDefinition.parse({ ...data, ...patch }))
})
test('delivery and risk signals are scoped projections of the current requirement and source day', (t) => {
  let now = '2028-02-29T23:59:59.999Z'
  const { ctx, id, store, read, change, advance } = scenario(t, {}, () => now)
  const key = store.atomic(() => store.insert('ONE', 'iteration', { ...plan, items: [id] })).id
  const report = () =>
    iterationReport.parse(JSON.parse(JSON.stringify(iterationDetails(ctx('viewer'), key))))
  const first = report()
  assert.equal(first.rows[0]?.late, false)
  change({ type: 'requirement.ask', question: 'Do recipients need email?' }, 'product')
  assert.deepEqual(report().rows[0]?.risks, ['questions'])
  const snapshot = report().snapshot
  now = '2028-03-01T00:00:00.000Z'
  assert.equal(report().rows[0]?.late, true)
  assert.notEqual(report().snapshot, snapshot)
  change(
    {
      type: 'requirement.answer',
      questionId: read().clarifications![0]!.id,
      outcome: 'answered',
      note: 'They do not.',
    },
    'product',
  )
  advance('review')
  assert.deepEqual(report().rows[0]?.risks, [])
  change({ type: 'review.decide', outcome: 'return', reason: 'Test again' }, 'reviewer')
  assert.deepEqual(report().rows[0]?.risks, ['design'])
  advance('acceptance')
  change(
    { type: 'review.check', criterion: 0, verdict: 'failed', evidence: 'Wrong path' },
    'reviewer',
  )
  assert.deepEqual(report().rows[0]?.risks, ['acceptance'])
  change(
    { type: 'review.check', criterion: 0, verdict: 'passed', evidence: 'Validated path' },
    'reviewer',
  )
  assert.deepEqual(report().rows[0]?.risks, [])
  advance('release')
  store.atomic(() => store.save('ONE', 'requirement', { ...read(), stage: 'done' }))
  assert.equal(report().plan.delivered, 1)
  assert.equal(report().rows[0]?.late, false)
  assert.deepEqual(report().rows[0]?.risks, [])
  assert.equal(first.plan.delivered, 0)
  assert.equal(iterationPage(ctx(), { status: 'open', offset: 0 }).items[0]!.delivered, 1)
})
test('a personal deadline can precede the plan, and an unavailable owner stays visible by id', (t) => {
  const { ctx, id, store, change, project } = scenario(t, {}, () => '2028-02-26T12:00:00.000Z')
  change({ type: 'requirement.update', value: { ...sampleBrief, due: '2028-02-25' } }, 'product')
  project.members = project.members.filter((m) => m.id !== 'product')
  const key = store.atomic(() => store.insert('ONE', 'iteration', { ...plan, items: [id] })).id
  const row = iterationDetails(ctx(), key).rows[0]!
  assert.equal(row.ownerName, 'product')
  assert.equal(row.late, true)
  assert.deepEqual(row.risks, ['owner'])
})
test('backlog is paged, searchable and excludes delivered, already scheduled and foreign work', (t) => {
  const { ctx, store, id, read } = scenario(t)
  store.atomic(() => {
    store.insert('ONE', 'iteration', { ...plan, items: [id] })
    store.insert('TWO', 'iteration', { ...plan, name: 'confidential', items: [id, 'ONE-2'] })
    store.insert('TWO', 'requirement', read(), 'TWO-1')
    for (let i = 0; i < 28; i++)
      triage(ctx(), {
        type: 'requirement.create',
        items: [],
        value: { ...sampleBrief, title: 'report-' + i },
      })
    store.save('ONE', 'requirement', {
      ...store.get('ONE', 'requirement', 'ONE-29'),
      stage: 'done',
    })
  })
  assert.equal(activeIteration(ctx(), id)?.name, 'Delivery')
  assert.equal(activeIteration(ctx(), 'ONE-2'), undefined)
  const page = (offset: number, q = '') =>
    iterationBacklog.parse(availableWork(ctx(), { offset, q }))
  const first = page(0)
  const next = page(iterationPageSize)
  assert.equal(first.items.length, iterationPageSize)
  const all = [...first.items, ...next.items].map((row) => row.id)
  const expected = store.db
    .prepare(
      "SELECT id FROM records WHERE project=? AND kind='requirement' AND status<>'done' AND id<>? ORDER BY json_extract(body,'$.priority'),coalesce(json_extract(body,'$.due'),'9999-99-99'), updated DESC,rowid DESC",
    )
    .all('ONE', id)
    .map((row) => row.id)
  assert.deepEqual(all, expected)
  assert.equal(new Set(all).size, 27)
  assert.equal(first.total, 27)
  assert.ok(!all.includes('ONE-29') && !all.includes(id) && !all.includes('TWO-1'))
  assert.ok(all.includes('ONE-2'))
  assert.equal(page(0, 'REPORT-22').items[0]?.id, 'ONE-24')
  assert.equal(page(0, 'one-23').total, 1)
  assert.equal(page(0, "%' or 1=1").total, 0)
})
test('HTTP reports never expose foreign plans, raw business inputs or engine credentials', async (t) => {
  const { store, config, id } = scenario(t)
  const [key, foreign] = store.atomic(() =>
    ['ONE', 'OTHER'].map(
      (p) => store.insert(p, 'iteration', { ...plan, items: p === 'ONE' ? [id] : [] }).id,
    ),
  )
  const app = await createServer({ store, config, origin: 'https://work.internal' })
  t.after(() => app.close())
  const get = (path: string, token = 'USER_VIEWER') =>
    app.inject({
      url: '/api/projects/ONE/' + path,
      headers: { host: 'work.internal', authorization: 'Bearer ' + testKey(token) },
    })
  assert.equal((await get('iterations/' + foreign)).statusCode, 404)
  assert.equal((await get('iterations', 'RUNNER_KEY')).statusCode, 401)
  for (const q of [
    '?status=other',
    '?offset=-1',
    '?extra=1',
    '?status=closed&status=open',
    '/backlog?q=' + 'z'.repeat(181),
  ])
    assert.equal((await get('iterations' + q)).statusCode, 400)
  const list = await get('iterations')
  assert.equal(list.statusCode, 200)
  assert.equal(list.headers['cache-control'], 'no-store')
  assert.equal(iterationList.parse(list.json()).openCount, 1)
  const report = await get('iterations/' + key)
  assert.equal(iterationReport.parse(report.json()).rows[0]?.title, sampleBrief.title)
  assert.ok(!report.body.includes(sampleBrief.description) && !report.body.includes('test-only'))
  const work = await get('requirements/' + id)
  assert.equal(work.json().iteration.id, key)
  assert.equal(iterationBacklog.parse((await get('iterations/backlog')).json()).total, 0)
})
