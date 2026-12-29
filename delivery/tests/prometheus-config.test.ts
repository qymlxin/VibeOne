import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileConnections, connectionInventory } from '../apps/server/connections.ts'
import { initialize, fromFile } from '../apps/server/instance.ts'
import { resourceRevision } from '../apps/server/probes.ts'
import { templateFor } from '../packages/contracts/catalog.ts'
import {
  draft,
  windowFromPlan,
  makePlan,
  normalizePlan,
  restorePlan,
} from '../packages/contracts/connections.ts'
import { planChanges, activateChanges } from '../scripts/connection-changes.ts'
import { fixture, testKey } from './fixtures.ts'
import { fields, operation } from './connections-fixture.ts'
import { windowPolicy, privateProm } from './prometheus-fixture.ts'

const continuous = {
  checkWindow: 'yes',
  metric: windowPolicy.metric,
  seriesLabels: 'job=private-check\nregion=华东',
  windowSeconds: '60',
  maxGapSeconds: '20',
  expectedSeries: '2',
}
test('old PromQL plans remain unchanged and window plans retain only literal equality selectors', (t) => {
  const { project } = fixture(t)
  const inventory = connectionInventory(project)
  const instant = operation('prometheus')
  assert.deepEqual(instant.values, {
    ...fields.prometheus,
    auth: 'yes',
    operator: 'gte',
    threshold: '1',
  })
  const current = makePlan(inventory, [instant])
  assert.deepEqual(normalizePlan(current), current)
  assert.equal(windowFromPlan(instant.values), undefined)
  const window = operation('prometheus', continuous)
  assert.deepEqual(windowFromPlan(window.values), windowPolicy)
  assert.equal(window.values.query, undefined)
  const disabled = operation('prometheus', { ...continuous, checkWindow: 'no' })
  assert.equal(disabled.values.seriesLabels, undefined)
  assert.equal(disabled.values.query, fields.prometheus!.query)
  const defaults = operation('prometheus', {
    checkWindow: 'yes',
    metric: 'service:ratio',
    seriesLabels: 'job=orders',
  })
  assert.deepEqual(windowFromPlan(defaults.values), {
    metric: 'service:ratio',
    labels: [{ name: 'job', value: 'orders' }],
    seconds: 300,
    maxGapSeconds: 45,
    expectedSeries: 1,
  })
  for (const [key, invalid] of Object.entries({
    seriesLabels: [
      '',
      'job',
      'job==orders',
      'job=~orders',
      'job!=orders',
      'job=foo\njob=bar',
      '__name__=up',
      'job={orders}',
      'job=foo bar',
      'job="orders"',
      'job=up\n\nregion=one',
      Array.from({ length: 9 }, (_, i) => 'label' + i + '=x').join('\n'),
    ],
    metric: ['sum(up)', 'on', 'job{a="b"}', 'job[60s]', 'job offset 1h', 'job #hidden'],
    url: [
      'https://metrics.example/%70ath',
      'https://metrics.example?query=secret',
      'http://metrics.example',
    ],
    windowSeconds: ['14', '3601', '15.5', '1e2', '059'],
    maxGapSeconds: ['2', '21', '301', '15.5'],
    expectedSeries: ['0', '33', '02', '-1'],
    threshold: ['NaN', 'Infinity', '0x1', '1e2'],
  }))
    for (const value of invalid)
      assert.throws(() => operation('prometheus', { ...continuous, [key]: value }), Error, key)
  assert.throws(
    () =>
      operation('prometheus', {
        ...continuous,
        windowSeconds: '3600',
        maxGapSeconds: '3',
        expectedSeries: '32',
      }),
    /16,384/,
  )
  for (const [row, hidden] of [
    [instant, 'seriesLabels'],
    [window, 'query'],
    [window, 'token'],
    [window, 'command'],
  ] as const) {
    const plan = makePlan(inventory, [row])
    plan.changes[0]!.values[hidden] = 'hidden'
    assert.throws(() => normalizePlan(plan), /隐藏字段/)
  }
})

test('continuous replacement requires explicit scope and private selectors never appear in installed inventory', (t) => {
  const { project } = fixture(t)
  const input = makePlan(connectionInventory(project), [
    operation('prometheus', { ...continuous, environment: 'stage' }),
  ])
  const current = compileConnections(project, input)
  assert.deepEqual(current.review.issues, [])
  const inv = connectionInventory(current.updated)
  const existing = inv.installed.find((r) => r.key === 'resource/prometheus')!
  assert.equal(existing.windowSeconds, 60)
  assert.match(existing.label, /连续 60 秒/)
  assert.doesNotMatch(JSON.stringify(inv), privateProm)
  assert.doesNotMatch(JSON.stringify(inv), /prometheus\.example|VO_ONE_PROMETHEUS|seriesLabels/)
  const replacement = (values: Record<string, string>) =>
    makePlan(inv, [
      draft(
        templateFor('prometheus')!,
        { ...fields.prometheus, environment: 'stage', ...values },
        existing,
      ),
    ])
  assert.throws(() => restorePlan(inv, JSON.stringify(replacement({}))), /明确选择/)
  assert.throws(() => compileConnections(current.updated, replacement({})), /明确选择/)
  const changed = compileConnections(
    current.updated,
    replacement({ ...continuous, maxGapSeconds: '19' }),
  )
  const resource = (project: typeof current.updated) =>
    project.resources.find((r) => r.type === 'prometheus')!
  assert.equal(resource(changed.updated).window?.maxGapSeconds, 19)
  assert.notEqual(
    resourceRevision(resource(changed.updated)),
    resourceRevision(resource(current.updated)),
  )
  const disabled = compileConnections(current.updated, replacement({ checkWindow: 'no' }))
  assert.deepEqual(disabled.review.issues, [])
  assert.equal(resource(disabled.updated).window, undefined)
  assert.equal(resource(disabled.updated).query, fields.prometheus!.query)
  assert.match(
    connectionInventory(disabled.updated).installed.find((r) => r.key === existing.key)!.label,
    /瞬时/,
  )
})
test('a continuous check does not fulfill the independent production business criterion', (t) => {
  const { project } = fixture(t)
  const prepare = (checks: string) =>
    compileConnections(
      project,
      makePlan(connectionInventory(project), [
        operation('quality'),
        operation('runtime'),
        operation('webhook', { checks }),
        operation('http'),
        operation('prometheus', continuous),
        operation('monitor', { id: 'prometheus' }),
      ]),
    )
  assert.match(prepare('version,prometheus').review.issues.join(' '), /独立业务检查/)
  assert.deepEqual(prepare('version,prometheus,api').review.issues, [])
})
test('WATCH example protects threshold and selector approvals, uses a private credential and rolls back', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vo-gateways-window-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'instance')
  const paths = initialize({ project: 'WATCH', name: 'Orders', owner: 'Owner', directory: dir })
  const current = () => fromFile(paths.config, paths.secrets).projects[0]!
  const request = {
    from: fileURLToPath(
      new URL('../deploy/examples/prometheus-window.connections.json', import.meta.url),
    ),
  }
  const source = readFileSync(request.from, 'utf8')
  assert.equal(restorePlan(connectionInventory(current()), source).length, 5)
  const review = planChanges(dir, request)
  assert.deepEqual(review.issues, [])
  assert.equal(review.missing.length, 1)
  assert.equal(review.credentials[0]?.source, 'operator')
  assert.throws(() => activateChanges(dir, request, review.approval), /private files/)
  for (const name of review.missing)
    writeFileSync(join(paths.secrets, name), testKey(name), { mode: 0o600 })
  const alternate = { from: join(root, 'edited.json') }
  for (const [key, value] of Object.entries({
    metric: 'heartbeat',
    seriesLabels: 'job=private-check',
    threshold: '0',
    expectedSeries: '1',
  })) {
    const edited = normalizePlan(JSON.parse(source))
    edited.changes[1]!.values[key] = value
    writeFileSync(alternate.from, JSON.stringify(edited), { mode: 0o600 })
    const modified = planChanges(dir, alternate)
    assert.doesNotMatch(JSON.stringify(modified), /job=|heartbeat|private-check/)
    assert.notEqual(modified.approval, review.approval)
    assert.throws(() => activateChanges(dir, alternate, review.approval))
  }
  const result = activateChanges(dir, request, review.approval)
  const project = current()
  const metric = project.resources.find((r) => r.type === 'prometheus')!
  const window = { seconds: 300, maxGapSeconds: 45, expectedSeries: 2 }
  assert.deepEqual(metric.window, {
    metric: 'up',
    labels: [
      { name: 'job', value: 'orders' },
      { name: 'environment', value: 'stage' },
    ],
    ...window,
  })
  assert.equal(
    review.destinations.find((r) => r.key === 'resource/orders-up')?.destination,
    new URL(metric.url).href,
  )
  const policy = review.policies.find((p) => p.key === 'resource/orders-up')!.after
  assert.ok(policy && 'selectorDigest' in policy)
  assert.match(policy.selectorDigest, /^[a-f0-9]{64}$/)
  assert.deepEqual(policy, {
    type: 'prometheus',
    environment: 'stage',
    window,
    operator: 'gte',
    threshold: 1,
    selectorDigest: policy.selectorDigest,
    resourceRevision: resourceRevision(metric),
  })
  assert.equal(project.monitors?.[0]?.id, metric.id)
  assert.deepEqual(project.dependencies?.[0]?.dependsOn, [metric.id])
  assert.deepEqual(project.environments[0]?.checks, ['orders-ready', metric.id])
  assert.doesNotMatch(
    JSON.stringify([review, result]),
    /test-only-|job=|seriesLabels|labels|query|environment=stage/,
  )
  const rollback = { revision: result.history }
  activateChanges(dir, rollback, planChanges(dir, rollback).approval)
  assert.deepEqual(current().resources, [])
  assert.deepEqual(current().environments, [])
})
