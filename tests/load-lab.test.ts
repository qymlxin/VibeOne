import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

function load(...args: string[]) {
  const result = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      'scripts/load-lab.ts',
      '--size',
      '110',
      '--clients',
      '4',
      ...args,
    ],
    { encoding: 'utf8', timeout: 60_000 },
  )
  assert.ifError(result.error)
  return result
}

test('the default workload keeps the opening wave even without a later sample', () => {
  const result = load('--cycles', '1')
  assert.equal(result.status, 0, result.stderr)
  const report = JSON.parse(result.stdout)
  const { workspace, server } = report
  assert.equal(workspace.start, 'direct')
  assert.equal(workspace.preparationMs, 0)
  assert.equal(workspace.preparedConnections, 0)
  assert.equal(workspace.preparedConnectionsUsed, 0)
  assert.equal(workspace.openingMs.count, 4)
  assert.equal(workspace.subsequentMs, null)
  assert.deepEqual(workspace.openingMs, report.operations.workspace)
  assert.equal(server.workspaceRequestToFinishMs.count, 4)
  assert.ok(server.connectionEvents >= 3)
  assert.equal(server.connectionSinceStartMs.count, server.connectionEvents)
  assert.equal(report.milliseconds.count, 4 * 12)
  assert.equal(report.tickets, 5)
  assert.equal(report.comments, 5)
  assert.equal(report.integrity, 'ok')
})

test('preparing a pool cannot hide requests or add setup probes to the measured workload', () => {
  const result = load(
    '--cycles',
    '3',
    '--start',
    'pooled',
    '--opening-p95-ms',
    '60000',
    '--subsequent-p95-ms',
    '60000',
    '--p95-ms',
    '60000',
  )
  assert.equal(result.status, 0, result.stderr)
  const report = JSON.parse(result.stdout)
  const { workspace, server } = report
  assert.equal(workspace.start, 'pooled')
  assert.equal(workspace.preparedConnections, 4)
  assert.equal(workspace.preparedConnectionsUsed, 4)
  assert.ok(workspace.preparationMs >= 0)
  assert.equal(workspace.openingMs.count, 4)
  assert.equal(workspace.subsequentMs.count, 8)
  assert.equal(workspace.openingBudgetMs, 60000)
  assert.equal(workspace.subsequentBudgetMs, 60000)
  assert.equal(report.budget, 60000)
  assert.equal(report.operations.workspace.count, 12)
  assert.equal(server.workspaceRequestToFinishMs.count, 12)
  assert.equal(report.operations.health, undefined)
  assert.equal(report.milliseconds.count, 4 * 3 * 12)
  assert.equal(report.tickets, 13)
  assert.equal(report.comments, 13)
  assert.equal(report.integrity, 'ok')
  assert.doesNotMatch(result.stdout, /127\.0\.0\.1|USER_|Bearer|user[0-9]|case-|[a-f0-9]{64}/)
})

test('unsupported or ambiguous load settings fail before a run begins', () => {
  for (const [args, message] of [
    [['--start', 'slow'], 'Expected direct or pooled start'],
    [['--start', 'pooled', '--start=direct'], 'Duplicate options'],
    [['--cycles', '1', '--subsequent-p95-ms', '10'], 'requires at least two cycles'],
    [['--opening-p95-ms', '0'], 'Expected a number from 1 to 60000'],
  ] as const) {
    const result = load(...args)
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.ok(result.stderr.includes(message), result.stderr)
  }
})
