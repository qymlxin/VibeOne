import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { Dispatch, Release } from '../packages/contracts/model.ts'
import type { FlowScope } from '../packages/contracts/flow.ts'
import { periodFacts, periodIntervals, periodDispatches } from '../apps/server/flow-period.ts'
import { fixture, sampleBrief } from './fixtures.ts'
const from = '2028-02-24T00:00:00.000Z',
  captured = '2028-03-01T01:02:03.004Z'
const ms = (at: string, delta: number) => new Date(Date.parse(at) + delta).toISOString()
const params = { project: 'ONE', from, captured, offset: 0 }
function lab(t: TestContext) {
  let time = captured
  const { store, member } = fixture(t, {}, () => time)
  const by = member('admin')
  const event = (type: string, id: string, at: string, p = 'ONE') => {
    time = at
    store.event(p, by, {
      type,
      subject: id,
      requirement: id.startsWith('ONE-') ? id : undefined,
      note: 'private note',
    })
  }
  const facts = (scope: FlowScope, offset = 0) =>
    periodFacts(store.db, { ...params, scope, offset })
  return { store, event, facts, by }
}
test('completion and incident windows use observed endings, exact UTC boundaries and prior openings', (t) => {
  const { store, event, facts } = lab(t)
  const report = randomUUID(),
    resolved = randomUUID(),
    missing = randomUUID()
  store.atomic(() => {
    for (const [i, n] of [0, 1, 2, 45, 500, 750, 980, 1150, 1480, 1500].entries()) {
      const id = 'ONE-' + (i + 1)
      const end = i === 0 ? captured : from
      event('requirement.create', id, ms(end, -n))
      event('release.close', id, end)
    }
    event('release.close', 'ONE-11', ms(from, -1))
    event('release.close', 'ONE-12', ms(captured, 1))
    event('release.close', 'ONE-13', from, 'TWO')
    event('incident.report', report, ms(from, -1))
    event('incident.resolve', report, from)
    event('incident.firing', resolved, ms(captured, -1000))
    event('incident.resolved', resolved, captured)
    event('incident.firing', missing, from, 'TWO')
    event('incident.resolved', missing, captured)
  })
  const result = facts('delivery')
  assert.deepEqual(result.delivery, { total: 10, missing: 0, medianMs: 625, p90Ms: 1480 })
  assert.deepEqual(result.items[0], {
    id: 'ONE-1',
    at: captured,
    start: captured,
    state: 'delivered',
    elapsedMs: 0,
  })
  assert.deepEqual(result.recovery, { total: 3, missing: 1, medianMs: 500.5, p90Ms: 1000 })
  const entries = facts('recovery').items
  assert.deepEqual(
    entries.find((x) => x.id === missing),
    { id: missing, at: captured, state: 'missing' },
  )
  assert.equal(entries.find((x) => x.id === resolved)?.elapsedMs, 1000)
  assert.equal(entries.find((x) => x.id === report)?.start, ms(from, -1))
  assert.doesNotMatch(JSON.stringify(result), /private|admin|ONE-13/)
})

test('ambiguous or reversed pairs contribute only missing intervals and never repeat a subject', (t) => {
  const { store, event, facts } = lab(t)
  store.atomic(() => {
    event('requirement.create', 'ONE-1', ms(from, 1))
    event('release.close', 'ONE-1', from)
    event('requirement.create', 'ONE-2', from)
    event('requirement.create', 'ONE-2', from)
    event('release.close', 'ONE-2', from)
    event('requirement.create', 'ONE-3', from)
    event('release.close', 'ONE-3', from)
    event('release.close', 'ONE-3', captured)
    event('release.close', 'ONE-4', from)
    event('requirement.create', 'ONE-4', from)
    event('release.close', 'ONE-5', from)
    event('requirement.create', 'ONE-6', from)
  })
  const data = facts('delivery')
  assert.deepEqual(data.delivery, { total: 5, missing: 5, medianMs: null, p90Ms: null })
  assert.ok(data.items.every((x) => x.state === 'missing' && x.elapsedMs === undefined))
  assert.equal(data.items[0]!.id, 'ONE-3')
  assert.deepEqual(data.recovery, { total: 0, missing: 0, medianMs: null, p90Ms: null })
})

test('production receipts retain their original scope, distinguish retries and skip test environments', (t) => {
  const { store, by, facts } = lab(t)
  const attempt = (
    action: Dispatch['action'],
    state: Dispatch['state'],
    receivedAt?: string,
    at = from,
  ): Dispatch => ({
    action,
    state,
    id: randomUUID(),
    at,
    receivedAt,
    evidence: 'private evidence',
    actor: by,
  })
  const release = (production: boolean, ...attempts: Dispatch[]): Release => ({
    id: randomUUID(),
    production,
    attempts,
    state: 'closed',
    delivery: 'webhook',
    checks: [],
    targetRevision: 'secret',
    createdBy: by,
    at: from,
    environment: 'private-environment',
    artifact: 'private artifact',
    fallback: 'secret',
    strategy: 'secret',
  })
  const future = ms(captured, 1),
    before = ms(from, -1)
  const earlier = attempt('deploy', 'succeeded', from, before)
  const pending = attempt('deploy', 'uncertain')
  const noReceipt = attempt('deploy', 'succeeded')
  const invalid = attempt('deploy', 'failed', 'broken time')
  const reversed = attempt('deploy', 'succeeded', from, captured)
  const retry = attempt('rollback', 'succeeded', captured)
  const releases = [
    release(true, earlier, attempt('rollback', 'failed', from), retry),
    release(true, attempt('deploy', 'failed', captured), pending, noReceipt, invalid, reversed),
    release(
      true,
      attempt('deploy', 'succeeded', before, before),
      attempt('deploy', 'failed', future),
      attempt('rollback', 'waiting', undefined, before),
    ),
    release(false, attempt('deploy', 'succeeded', captured), attempt('rollback', 'failed', from)),
    release(true),
  ]
  store.atomic(() => {
    for (const p of ['ONE', 'TWO'])
      store.insert(
        p,
        'requirement',
        {
          ...sampleBrief,
          stage: 'development',
          designs: [],
          tasks: [],
          taskSequence: 0,
          decisions: [],
          createdBy: by,
          releases,
        },
        p + '-1',
      )
  })
  const data = facts('deploy')
  assert.deepEqual(data.deploy, { succeeded: 1, failed: 1, unconfirmed: 4 })
  assert.deepEqual(data.rollback, { succeeded: 1, failed: 1, unconfirmed: 0 })
  assert.equal(data.items.length, 6)
  assert.equal(data.items.find((x) => x.attempt === reversed.id)?.at, captured)
  assert.equal(data.items.find((x) => x.attempt === invalid.id)?.state, 'unconfirmed')
  assert.equal(data.items.find((x) => x.attempt === earlier.id)?.at, from)
  assert.equal(data.items.find((x) => x.attempt === pending.id)?.state, 'unconfirmed')
  assert.equal(data.items.find((x) => x.attempt === noReceipt.id)?.state, 'unconfirmed')
  assert.equal(facts('rollback').items[0]!.attempt, retry.id)
  assert.doesNotMatch(JSON.stringify(data), /private|admin|TWO|secret/)
})

test('period aggregation uses project indexes and emits only one stable evidence page', (t) => {
  const { store, event, facts } = lab(t)
  store.atomic(() => {
    for (let n = 1; n <= 42; n++) event('incident.resolved', randomUUID(), from)
  })
  const first = facts('recovery'),
    second = facts('recovery', 20),
    last = facts('recovery', 40)
  assert.deepEqual([first.items.length, second.items.length, last.items.length], [20, 20, 2])
  assert.equal(new Set([...first.items, ...second.items, ...last.items].map((x) => x.id)).size, 42)
  assert.equal(facts('active').items.length, 0)
  const plan = (sql: string) =>
    store.db
      .prepare('EXPLAIN QUERY PLAN ' + sql)
      .all({ ...params, scope: 'delivery' })
      .map((row) => row.detail)
      .join('\n')
  assert.match(plan(periodIntervals), /SEARCH audit USING INDEX audit_project/)
  assert.match(plan(periodDispatches), /SEARCH q USING INDEX queue_released/)
  assert.match(plan(periodDispatches), /SEARCH r USING INDEX sqlite_autoindex_records_1/)
})
