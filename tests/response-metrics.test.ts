import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { scenario, settings, testKey } from './fixtures.ts'
import { loadConfig } from '../apps/server/config.ts'
import { createServer } from '../apps/server/server.ts'
import { Store } from '../apps/server/store.ts'
import { Runs } from '../apps/server/runs.ts'
import { executeCommand } from '../apps/server/commands.ts'
import { acceptAlerts } from '../apps/server/incidents.ts'
import { responseMetrics, responseQuery } from '../apps/server/response-metrics.ts'

const empty = {
  unresolved: 0,
  waiting: 0,
  waitingSeconds: 0,
  unresolvedSeconds: 0,
  handedOver: 0,
  awaitingReview: 0,
  corrective: 0,
  overdue: 0,
}
function setup(t: TestContext) {
  let now = Date.parse('2027-02-28T23:59:00.001Z')
  const { store, project, ctx } = scenario(t, {}, () => new Date(now).toISOString())
  const runs = new Runs(store)
  function act(input: object, as: 'operator' | 'developer' = 'operator') {
    return executeCommand(ctx(as), runs, randomUUID(), input)
  }
  function report(severity = 'critical') {
    const { id } = act({
      type: 'incident.report',
      title: 'private case',
      detail: 'private trace',
      severity,
    })
    return {
      id,
      send(input: object, as?: 'operator' | 'developer') {
        return act({ ...input, id, version: store.get('ONE', 'incident', id).version }, as)
      },
    }
  }
  function check(expected: Partial<typeof empty> = {}, severity = 'critical') {
    const rows = responseMetrics(store, project.id)
    assert.deepEqual(
      rows.map((r) => r.severity),
      ['critical', 'warning', 'info'],
    )
    assert.deepEqual(
      rows.find((r) => r.severity === severity),
      { severity, ...empty, ...expected },
    )
  }
  return {
    store,
    project,
    report,
    check,
    advance(ms: number) {
      now += ms
    },
  }
}
const claim = { type: 'incident.acknowledge' }
const resolve = { type: 'incident.resolve', resolution: 'recovered' }
const review = {
  type: 'incident.review',
  impact: 'affected',
  causeStatus: 'confirmed',
  cause: 'fixed',
  recovery: 'checked',
}
const task = { title: 'private plan', owner: 'developer', due: '2027-02-28' }
function action(kind: string, id = 1, fields: object = {}) {
  return {
    type: 'incident.action',
    action: 'A-' + id,
    change: { kind, ...fields },
    note: 'private reason',
  }
}

test('age uses local registration, survives repeated handovers and chooses the oldest remaining work', (t) => {
  const { report, advance, check } = setup(t)
  check()
  const first = report()
  advance(-1000)
  check({ waiting: 1, unresolved: 1 })
  advance(6099)
  first.send({ type: 'incident.log', kind: 'mitigation', note: 'private progress' })
  const next = report()
  check({ waiting: 2, waitingSeconds: 5, unresolved: 2, unresolvedSeconds: 5 })
  first.send(claim)
  first.send({ type: 'incident.handover', to: 'admin', note: 'private first shift' })
  first.send({ type: 'incident.handover', to: 'operator', note: 'private second shift' })
  advance(2999)
  check({ waiting: 1, waitingSeconds: 2, unresolved: 2, unresolvedSeconds: 8, handedOver: 1 })
  first.send(resolve)
  check({ waiting: 1, waitingSeconds: 2, unresolved: 1, unresolvedSeconds: 2, awaitingReview: 1 })
  first.send({ ...review, actions: [], noAction: 'already fixed' })
  next.send(claim)
  check({ unresolved: 1, unresolvedSeconds: 2 })
  next.send(resolve)
  check({ awaitingReview: 1 })
})
test('alert recovery clears registration age even without an acknowledgment and keeps one pending review', (t) => {
  const { store, project, check, advance } = setup(t)
  const send = (status: string) =>
    acceptAlerts(store, project, {
      alerts: [
        {
          status,
          fingerprint: 'customer-name',
          startsAt: '2020-01-01T00:00:00.000Z',
          labels: { severity: 'not-an-enum' },
        },
      ],
    })
  send('firing')
  advance(2500)
  send('firing')
  check({ waiting: 1, waitingSeconds: 2, unresolved: 1, unresolvedSeconds: 2 }, 'warning')
  send('resolved')
  send('resolved')
  check({ awaitingReview: 1 }, 'warning')
  check()
})
test('UTC overdue work counts individual open actions, including reopened and reassigned items', (t) => {
  const { report, check, advance } = setup(t)
  const { send } = report()
  send(resolve)
  send({
    ...review,
    actions: [
      task,
      { ...task, title: 'tomorrow', due: '2027-03-01' },
      { ...task, title: 'also today' },
    ],
  })
  send(action('report'), 'developer')
  advance(59998)
  check({ corrective: 3 })
  advance(1)
  check({ corrective: 3, overdue: 2 })
  send(action('waive', 3))
  check({ corrective: 2, overdue: 1 })
  send(action('verify'))
  check({ corrective: 1 })
  send(action('reopen', 3))
  check({ corrective: 2, overdue: 1 })
  send(action('assign', 3, { owner: 'admin', due: '2027-03-02' }))
  check({ corrective: 2 })
  advance(86400000)
  check({ corrective: 2, overdue: 1 })
  send(action('verify', 2))
  send(action('verify', 3))
  check()
  send({
    ...review,
    reason: 'additional finding',
    actions: [{ ...task, title: 'new action', due: '2027-03-02' }],
  })
  check({ corrective: 1 })
})
test('matching incident IDs across projects cannot duplicate or replace deadlines', (t) => {
  const { store, report, check, advance } = setup(t)
  const { id, send } = report()
  send(resolve)
  send({ ...review, actions: [task] })
  const book = store.get('ONE', 'incidentBook', id)
  const other = store.get('ONE', 'incident', id)
  store.atomic(() => {
    store.insert(
      'TWO',
      'incidentBook',
      { ...book, actions: [...book.actions, { ...book.actions[0]!, id: 'A-2' }] },
      id,
    )
    store.insert(
      'TWO',
      'incident',
      { ...other, review: { ...other.review!, pending: 2, actions: 2 } },
      id,
    )
  })
  advance(60000)
  check({ corrective: 1, overdue: 1 })
  assert.deepEqual(responseMetrics(store, 'TWO')[0], {
    ...empty,
    severity: 'critical',
    corrective: 2,
    overdue: 2,
  })
  // A missing active book must not borrow the foreign project or report zero overdue.
  store.db
    .prepare("DELETE FROM records WHERE project='ONE' AND kind='incidentBook' AND id=?")
    .run(id)
  assert.throws(() => responseMetrics(store, 'ONE'), /Inconsistent/)
})
test('opening a pre-index database preserves its version and excludes completed history from the scrape', (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'vo-gateways-response-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const file = join(temp, 'case.sqlite')
  const now = () => '2027-02-28T00:00:00.000Z'
  let store = new Store(file, now)
  t.after(() => store.close())
  const version = () => store.db.prepare('PRAGMA user_version').get()?.user_version
  const original = version()
  store.db.exec('DROP INDEX incident_response_work')
  const incident = {
    title: 'private case',
    detail: 'private details',
    severity: 'info',
    status: 'resolved',
    origin: 'manual',
  } as const
  store.atomic(() => {
    store.insert('ONE', 'incident', incident)
    for (let i = 0; i < 400; i++) {
      store.insert('ONE', 'incident', {
        ...incident,
        review: { revision: 1, owners: [], actions: 0, pending: 0 },
      })
    }
    store.insert('ONE', 'incident', { ...incident, status: 'open' })
  })
  store.close()
  store = new Store(file, now)
  assert.equal(version(), original)
  const plan = store.db
    .prepare('EXPLAIN QUERY PLAN ' + responseQuery)
    .all({ project: 'ONE', today: '2027-02-28' })
    .map((row) => String(row.detail))
    .join('\n')
  assert.match(plan, /SEARCH records USING (?:COVERING )?INDEX incident_response_work \(project=\?/)
  assert.match(plan, /SEARCH b USING (?:COVERING )?INDEX .*project=\? AND kind=\? AND id=\?/)
  assert.doesNotMatch(plan, /SCAN (records|b)\b/)
  const before = store.db.prepare('SELECT total_changes() AS n').get()?.n
  for (let n = 0; n < 2; n++) {
    assert.deepEqual(responseMetrics(store, 'ONE')[2], {
      ...empty,
      severity: 'info',
      unresolved: 1,
      waiting: 1,
      awaitingReview: 1,
    })
  }
  assert.equal(store.db.prepare('SELECT total_changes() AS n').get()?.n, before)
  assert.equal(store.db.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok')
  store.close()
  store = new Store(file, now)
  assert.equal(version(), original)
  assert.equal(store.count('ONE', 'incident'), 402)
})

const gauges = [
  'unresolved_incidents',
  'unacknowledged_incidents',
  'oldest_unacknowledged_incident_age_seconds',
  'oldest_unresolved_incident_age_seconds',
  'handed_over_incidents',
  'incidents_awaiting_review',
  'open_corrective_actions',
  'overdue_corrective_actions',
] as const

test('the project-only scrape has exactly three fixed severity series per family, independent of case volume', async (t) => {
  const { store, report, advance } = setup(t)
  const {
    users,
    projects: [base],
  } = settings()
  const members = base!.members
  const config = loadConfig(
    {
      users,
      projects: [
        { ...base, metricsKey: 'PROM_READ' },
        { id: 'TWO', name: 'Other', members, metricsKey: 'OTHER_READ' },
        { id: 'OFF', name: 'Disabled', members },
      ],
    },
    testKey,
  )
  const host = 'test.example'
  const app = await createServer({ store, config, origin: 'https://' + host })
  t.after(() => app.close())
  const scrape = (p = 'ONE', key = 'PROM_READ') =>
    app.inject({
      url: '/api/metrics/' + p,
      headers: { host, authorization: 'Bearer ' + testKey(key) },
    })
  for (const [p, key] of [
    ['TWO', 'PROM_READ'],
    ['OFF', 'PROM_READ'],
    ['ONE', 'OTHER_READ'],
    ['ONE', 'ALERT_KEY'],
    ['ONE', 'USER_ADMIN'],
  ] as const) {
    const response = await scrape(p, key)
    assert.equal(response.statusCode, 401)
    assert.ok(!response.body.includes('vibeone_'))
  }
  const levels = ['critical', 'warning', 'info']
  function counts(body: string) {
    assert.equal(body.match(/^vibeone_\w+\{severity=/gm)?.length, 24)
    assert.doesNotMatch(
      body,
      /private|test-only|https:|PROM_READ|ONE|TWO|operator|developer|2027|[0-9a-f]{8}-[0-9a-f]{4}/,
    )
    return gauges.map((name) => {
      const lines = body.split('\n').filter((line) => line.startsWith('vibeone_' + name + '{'))
      assert.equal(lines.length, 3)
      assert.match(body, new RegExp('^# TYPE vibeone_' + name + ' gauge$', 'm'))
      return lines.map((line, i) => {
        const prefix = 'vibeone_' + name + '{severity="' + levels[i] + '"} '
        assert.ok(line.startsWith(prefix))
        const value = line.slice(prefix.length)
        assert.match(value, /^\d+$/)
        return +value
      })
    })
  }
  const baseline = await scrape()
  assert.equal(baseline.statusCode, 200)
  assert.deepEqual(
    counts(baseline.body),
    gauges.map(() => [0, 0, 0]),
  )
  const first = report()
  first.send(claim)
  first.send({ type: 'incident.handover', to: 'admin', note: 'private shift' })
  const resolved = report('info')
  resolved.send(resolve)
  const correction = report('warning')
  correction.send(resolve)
  correction.send({ ...review, actions: [task, { ...task, due: '2027-03-01' }] })
  advance(10100)
  for (let i = 0; i < 72; i++) report()
  advance(50100)
  const before = store.db.prepare('SELECT total_changes() AS n').get()?.n
  const result = await scrape()
  assert.equal(result.headers['cache-control'], 'no-store')
  assert.deepEqual(counts(result.body), [
    [73, 0, 0],
    [72, 0, 0],
    [50, 0, 0],
    [60, 0, 0],
    [1, 0, 0],
    [0, 0, 1],
    [0, 2, 0],
    [0, 1, 0],
  ])
  assert.equal(
    (await scrape('TWO', 'OTHER_READ')).body.includes(
      'vibeone_unacknowledged_incidents{severity="critical"} 0\n',
    ),
    true,
  )
  assert.equal(store.db.prepare('SELECT total_changes() AS n').get()?.n, before)
  assert.equal(store.count('ONE', 'probe'), 0)
  assert.equal(store.count('ONE', 'run'), 0)
})
