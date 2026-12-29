import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { flow, openQueue } from '../apps/server/flow.ts'
import { acceptAlerts, incidentCommand } from '../apps/server/incidents.ts'
import type { Incident, Stage } from '../packages/contracts/model.ts'
import { fixture, sampleBrief } from './fixtures.ts'
const capture = '2029-02-01T23:54:58.123Z'
function setup(t: TestContext) {
  let now = capture
  const { store, member, project } = fixture(t, {}, () => now)
  const actor = member('product')
  const context = { store, project, member: actor }
  function req(id: number, stage: Stage, due?: string, p = 'ONE') {
    const item = store.insert(
      p,
      'requirement',
      {
        ...sampleBrief,
        description: 'confidential requirement text',
        stage,
        taskSequence: 0,
        due,
        tasks: [],
        designs: [],
        decisions: [],
        createdBy: actor,
        releases: [],
      },
      p + '-' + id,
    )
    store.event(p, actor, {
      type: 'requirement.create',
      subject: item.id,
      requirement: item.id,
      note: 'sensitive heading',
    })
    return item
  }
  const incident = (status: Incident['status'], requirement?: string, p = 'ONE') =>
    store.insert(p, 'incident', {
      requirement,
      origin: 'manual',
      title: 'confidential title',
      detail: 'private incident details',
      severity: 'critical',
      status,
    })
  return {
    store,
    member,
    context,
    req,
    incident,
    set: (at: string) => {
      now = at
    },
    report: (query: object = {}) => flow(context, query, false),
  }
}
test('backlog includes old unfinished work and counts each incident-linked requirement once', (t) => {
  const { store, req, incident, report, set } = setup(t)
  set('2027-01-01T01:00:00.000Z')
  store.atomic(() => {
    req(1, 'development', '2029-01-31')
    req(2, 'development', '2029-02-01')
    req(3, 'review', '2029-02-03')
    req(4, 'done', '2028-01-01')
    req(5, 'observation')
    req(9, 'development', '2028-01-01', 'TWO')
    incident('open', 'ONE-1')
    incident('acknowledged', 'ONE-1')
    incident('resolved', 'ONE-2')
    incident('open', 'ONE-4')
    incident('open')
    incident('open', 'ONE-3', 'TWO')
  })
  set(capture)
  const data = report({ scope: 'backlog', days: '7' })
  assert.equal(data.active, 4)
  assert.equal(data.page.total, 4)
  assert.deepEqual(
    data.stages.find((x) => x.stage === 'development'),
    { stage: 'development', backlog: 2, blocked: 1, overdue: 1 },
  )
  assert.deepEqual(
    data.page.items.map((x) => [x.id, x.blocked, x.overdue]),
    [
      ['ONE-1', true, true],
      ['ONE-2', false, false],
      ['ONE-3', false, false],
      ['ONE-5', false, false],
    ],
  )
  assert.deepEqual(report({ days: '90' }).stages, data.stages)
  assert.equal(report({ scope: 'backlog', stage: 'review' }).page.total, 1)
  assert.equal(report({ scope: 'blocked', stage: 'review' }).page.total, 0)
  assert.equal(report({ scope: 'blocked', stage: 'development' }).page.total, 1)
  assert.equal(report({ scope: 'overdue' }).page.total, 1)
  assert.deepEqual(
    report({ scope: 'active' })
      .page.items.map((r) => r.state)
      .sort(),
    ['acknowledged', 'open', 'open', 'open'],
  )
  assert.doesNotMatch(JSON.stringify(data), /private|confidential|sensitive|订单|product|TWO/)
  const plan = store.db
    .prepare('EXPLAIN QUERY PLAN ' + openQueue + ' SELECT * FROM pending')
    .all({ project: 'ONE', today: capture.slice(0, 10) })
    .map((r) => r.detail)
    .join('\n')
  assert.match(plan, /SEARCH records USING INDEX by_state/)
  assert.match(plan, /SEARCH q USING INDEX/)
  assert.doesNotMatch(plan, /SCAN .*LEFT-JOIN/)
})

test('pages carry one project revision, reject changed data and reset at UTC midnight', (t) => {
  const { store, req, report, set } = setup(t)
  store.atomic(() => {
    for (let i = 1; i <= 41; i++) req(i, 'design')
  })
  const first = report({ scope: 'backlog' })
  assert.equal(first.days, 30)
  assert.equal(first.from, '2029-01-03T00:00:00.000Z')
  assert.equal(first.page.items.length, 20)
  const query = { scope: 'backlog', offset: '20', revision: first.revision }
  set('2029-02-01T23:59:59.999Z')
  store.atomic(() => req(1, 'development', undefined, 'TWO'))
  const second = report(query)
  const last = report({ ...query, offset: '40' })
  assert.equal(second.page.items.length, 20)
  assert.equal(last.page.items.length, 1)
  assert.equal(
    new Set([first, second, last].flatMap((page) => page.page.items.map((r) => r.id))).size,
    41,
  )
  assert.throws(() => report({ ...query, days: '7' }), { statusCode: 409 })
  set('2029-02-02T00:00:00.000Z')
  assert.throws(() => report(query), { statusCode: 409 })
  const after = report()
  store.atomic(() => req(42, 'design'))
  assert.throws(() => report({ ...query, revision: after.revision }), { statusCode: 409 })
})

test('actual incident commands and resolution-only alerts produce independent recovery evidence', (t) => {
  const { context, member, store, report, set } = setup(t)
  const start = '2028-12-20T23:00:00.000Z'
  set(start)
  const manual = store.atomic(() =>
    incidentCommand(context, {
      type: 'incident.report',
      severity: 'info',
      title: 'private',
      detail: 'secret',
    }),
  )
  set(capture)
  store.atomic(() =>
    incidentCommand(
      { ...context, member: member('operator') },
      { type: 'incident.resolve', id: manual.id, version: 1, resolution: 'sensitive' },
    ),
  )
  acceptAlerts(store, context.project, {
    alerts: [
      {
        status: 'resolved',
        startsAt: start,
        fingerprint: 'external-id',
        labels: { alertname: 'private source' },
      },
    ],
  })
  const data = report({ days: '7', scope: 'recovery' })
  assert.equal(data.recovery.total, 2)
  assert.equal(data.recovery.missing, 1)
  assert.equal(data.recovery.medianMs, Date.parse(capture) - Date.parse(start))
  assert.equal(data.page.items.find((x) => x.id === manual.id)?.start, start)
  assert.equal(data.active, 0)
  assert.doesNotMatch(JSON.stringify(data), /sensitive|secret|private|external-id/)
})

test('only project administrators and product users can read the report', (t) => {
  const { context, member } = setup(t)
  assert.equal(flow({ ...context, member: member('admin') }, {}, true).demo, true)
  for (const role of ['operator', 'reviewer', 'developer', 'viewer'] as const) {
    assert.throws(() => flow({ ...context, member: member(role) }, {}, false), { statusCode: 403 })
  }
})
