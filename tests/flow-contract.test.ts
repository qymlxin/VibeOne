import test from 'node:test'
import assert from 'node:assert/strict'
import { flowQuery, flowReport } from '../packages/contracts/flow-schema.ts'
import { stages } from '../packages/contracts/model.ts'

test('project flow accepts UTC presets and requires a matching revision for paging', () => {
  assert.deepEqual(flowQuery.parse({}), { days: '30', scope: 'delivery', offset: '0' })
  for (const days of ['7', '30', '90']) {
    const q = {
      days,
      scope: 'blocked',
      stage: 'development',
      offset: '20',
      revision: 'f'.repeat(64),
    }
    assert.deepEqual(flowQuery.parse(q), q)
  }
  for (const bad of [
    { days: '31' },
    { limit: 200 },
    { project: 'TWO' },
    { offset: '20' },
    { offset: '02' },
    { offset: '2', revision: 'b'.repeat(64) },
    { stage: 'development' },
    { scope: 'backlog', stage: 'done' },
    { stage: 'review', scope: 'recovery' },
    { scope: 'unknown' },
    { offset: '1000020', revision: 'e'.repeat(64) },
    { revision: 'invalid' },
  ]) {
    assert.equal(flowQuery.safeParse(bad).success, false)
  }
})

test('project flow output rejects unexpected business fields, invalid durations and oversized pages', () => {
  const at = '2028-01-01T00:00:00.000Z'
  const item = { id: 'TEAM-1', at, state: 'delivered', start: at, elapsedMs: 0 }
  const page = { scope: 'delivery', total: 1, offset: 0, items: [item] }
  const dispatch = { succeeded: 0, failed: 0, unconfirmed: 0 }
  const input = {
    format: 'io.vibeone.project-flow.v1',
    project: 'TEAM',
    days: 7,
    captured: at,
    from: '2027-12-26T00:00:00.000Z',
    demo: false,
    revision: 'e'.repeat(64),
    delivery: { total: 1, missing: 0, medianMs: 0, p90Ms: 0 },
    recovery: { total: 0, missing: 0, medianMs: null, p90Ms: null },
    deploy: dispatch,
    rollback: dispatch,
    active: 0,
    page,
    stages: stages.slice(0, -1).map((stage) => ({ stage, backlog: 0, blocked: 0, overdue: 0 })),
  }
  assert.deepEqual(flowReport.parse(input), input)
  for (const invalid of [
    { ...input, token: 'secret' },
    { ...input, project: 'NEXT' },
    { ...input, from: at },
    { ...input, delivery: { ...input.delivery, missing: 1 } },
    { ...input, page: { ...page, total: 21, items: Array(21).fill(item) } },
    ...[
      { title: 'private' },
      { link: 'https://service.example' },
      { elapsedMs: 1 },
      { id: 'INCIDENT' },
    ].map((extra) => ({ ...input, page: { ...page, items: [{ ...item, ...extra }] } })),
  ])
    assert.equal(flowReport.safeParse(invalid).success, false)
})
