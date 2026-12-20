import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './fixtures.ts'
import { operation } from './connections-fixture.ts'
import { makePlan, type Draft } from '../packages/contracts/connections.ts'
import { connectionInventory, compileConnections } from '../apps/server/connections.ts'
const rule = { id: 'probe', interval: 60, failures: 3, recoveries: 2, severity: 'warning' }
test('monitor rules require one existing resource and contain no independent credentials or endpoints', (t) => {
  const { project } = fixture(t)
  const inventory = connectionInventory(project)
  const change = operation('monitor', { id: 'probe' })
  assert.equal(change.key, 'monitor/probe')
  const { updated, review } = compileConnections(project, makePlan(inventory, [change]))
  assert.deepEqual(updated.monitors, [rule])
  assert.deepEqual(review, { credentials: [], issues: [] })
  assert.ok(connectionInventory(updated).installed.find((x) => x.key === 'monitor/probe'))
  assert.throws(() => compileConnections(updated, makePlan(connectionInventory(updated), [change])))
  const remove: Draft = { ...change, action: 'remove', values: {} }
  assert.deepEqual(
    compileConnections(updated, makePlan(connectionInventory(updated), [remove])).updated.monitors,
    [],
  )
  const modified = {
    ...operation('monitor', { id: 'probe', interval: '900', severity: 'critical' }),
    action: 'replace' as const,
  }
  assert.deepEqual(
    compileConnections(updated, makePlan(connectionInventory(updated), [modified])).updated
      .monitors,
    [{ ...rule, interval: 900, severity: 'critical' }],
  )
  assert.match(
    compileConnections(project, makePlan(inventory, [operation('monitor')])).review.issues.join(),
    /找不到资源/,
  )
  assert.throws(() =>
    makePlan(inventory, [
      { ...change, values: { ...change.values, url: 'https://other.example' } },
    ]),
  )
  for (const values of [
    { interval: '1' },
    { failures: '0' },
    { recoveries: '11' },
    { failures: '0.5' },
    { severity: 'high' },
  ] as Record<string, string>[])
    assert.throws(() => operation('monitor', values))
})
