import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { fixture, testKey, scenario, checkpoint, sampleBrief } from './fixtures.ts'
import { usage } from '../apps/server/usage.ts'
import { usageReport } from '../packages/contracts/usage-schema.ts'
import { createServer } from '../apps/server/server.ts'
import { Runs } from '../apps/server/runs.ts'
import { executeCommand } from '../apps/server/commands.ts'
import type { Engine, Role } from '../packages/contracts/model.ts'
const captured = '2028-03-01T05:01:02.000Z'
test('usage groups UTC starts, distinguishes missing pairs from zero, and excludes other projects and future dates', (t) => {
  const { store, member, project } = fixture(t, {}, () => captured)
  const context = { store, member: member('admin'), project }
  const add = (
    startedAt?: string,
    pair?: [number, number],
    engine: Engine = 'codex',
    role: Role = 'reviewer',
    p = 'ONE',
  ) =>
    store.insert(p, 'run', {
      requirement: 'ONE-20',
      revision: 2,
      engine,
      role,
      instruction: 'private note',
      requester: member('product'),
      status: pair ? 'succeeded' : 'cancelled',
      startedAt,
      steps: [],
      ...(pair
        ? { result: { summary: 'confidential output', usage: { input: pair[0], output: pair[1] } } }
        : {}),
    })
  store.atomic(() => {
    add()
    add('2028-01-31T23:59:59.999Z', [20, 9])
    add('2028-02-24T00:00:00.000Z', [0, 0])
    add('2028-02-23T23:59:59.999Z', [85, 15])
    add('2028-02-29T00:00:00.000Z')
    add('2028-03-01T00:00:00.000Z', [60, 7])
    add(captured, [68, 9])
    add(captured)
    add(captured, [7, 2], 'claude')
    add(captured, [91, 13], 'codex', 'sre')
    add(captured, [18, 18], 'claude', 'sre', 'TWO')
    add('2028-03-01T05:01:02.001Z', [55, 55])
  })
  const report = usage(context, { days: '7' }, false)
  assert.equal(report.rows.length, 5)
  const fields = { engine: 'codex', role: 'reviewer' }
  assert.deepEqual(report.rows[0], {
    ...fields,
    day: '2028-02-24',
    started: 1,
    reported: 1,
    input: 0,
    output: 0,
  })
  assert.deepEqual(report.rows[1], {
    ...fields,
    day: '2028-02-29',
    started: 1,
    reported: 0,
    input: null,
    output: null,
  })
  assert.deepEqual(report.rows[3], {
    ...fields,
    day: '2028-03-01',
    started: 3,
    reported: 2,
    input: 128,
    output: 16,
  })
  assert.equal(report.rows[2]?.engine, 'claude')
  assert.equal(report.rows[4]?.role, 'sre')
  assert.doesNotMatch(JSON.stringify(report), /ONE-20|private|product|confidential|TWO/)
  assert.equal(usage(context, {}, false).rows.length, 6)
  assert.equal(usage(context, { days: '90' }, true).rows.length, 7)
  assert.throws(() => usageReport.parse({ ...report, rows: [report.rows[0], ...report.rows] }))
  assert.throws(() => usageReport.parse({ ...report, rows: [{ ...report.rows[0], reported: 0 }] }))
})
test('project usage requires a project administrator, accepts only the three windows, and is never cached', async (t) => {
  const { store, config } = fixture(t, {}, () => captured)
  const app = await createServer({ store, config, origin: 'https://work.internal' })
  t.after(() => app.close())
  const read = (role: string, params = '') =>
    app.inject({
      url: '/api/projects/ONE/usage' + params,
      headers: { host: 'work.internal', authorization: 'Bearer ' + testKey('USER_' + role) },
    })
  for (const role of ['VIEWER', 'DEVELOPER', 'OPERATOR', 'REVIEWER', 'PRODUCT'])
    assert.equal((await read(role)).statusCode, 403)
  for (const q of ['?days=2', '?days=07', '?days=', '?days=91', '?days=7&days=30', '?member=admin'])
    assert.equal((await read('ADMIN', q)).statusCode, 400)
  const res = await read('ADMIN')
  assert.equal(res.statusCode, 200)
  assert.equal(res.headers['cache-control'], 'no-store')
  assert.deepEqual(res.json(), {
    format: 1,
    project: 'ONE',
    captured,
    days: 30,
    demo: false,
    rows: [],
  })
})
test('a role is counted when leased, reports after completion and survives duplicate delivery', (t) => {
  const { store, project, ctx, id, read } = scenario(t, {}, () => captured)
  const queue = new Runs(store)
  const poll = () => queue.claim(project, 'test', ['codex'])
  const rows = () => usage(ctx(), {}, false).rows
  poll()
  executeCommand(ctx(), queue, randomUUID(), {
    type: 'run.queue',
    id,
    version: read().version,
    engine: 'codex',
    role: 'analyst',
  })
  assert.deepEqual(rows(), [])
  const job = poll()!
  assert.equal(rows()[0]?.reported, 0)
  const { title, description, criteria } = sampleBrief
  const finish = () =>
    queue.finish(project, {
      id: job.id,
      lease: job.lease,
      steps: [],
      completion: {
        status: 'succeeded',
        result: {
          summary: 'brief',
          brief: { title, description, criteria },
          usage: { input: 72, output: 11 },
          checkpoint,
        },
      },
    })
  finish()
  assert.deepEqual(rows(), [
    {
      day: '2028-03-01',
      role: 'analyst',
      engine: 'codex',
      started: 1,
      reported: 1,
      input: 72,
      output: 11,
    },
  ])
  assert.throws(finish, { code: 'lease_lost' })
  assert.equal(rows()[0]?.input, 72)
})
