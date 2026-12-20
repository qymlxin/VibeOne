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
  capacityFromPlan,
  makePlan,
  normalizePlan,
  restorePlan,
} from '../packages/contracts/connections.ts'
import { planChanges, activateChanges } from '../scripts/connection-changes.ts'
import { fixture, testKey } from './fixtures.ts'
import { fields, operation } from './connections-fixture.ts'

const scoped = { checkMount: 'yes', mountpoint: '/var/lib/volumes' }
const defaults = {
  mountpoint: scoped.mountpoint,
  minMemoryPercent: 5,
  minSpacePercent: 10,
  minInodesPercent: 10,
}
test('the existing node plan remains stable while combined checks require one path and explicit scope', (t) => {
  const { project } = fixture(t)
  const input = connectionInventory(project)
  const legacy = operation('node')
  assert.deepEqual(legacy.values, { ...fields.node, auth: 'yes' })
  const previous = makePlan(input, [legacy])
  assert.deepEqual(normalizePlan(previous), previous)
  assert.equal(capacityFromPlan(legacy.values), undefined)
  const combined = operation('node', scoped)
  assert.deepEqual(capacityFromPlan(combined.values), defaults)
  assert.equal(operation('node', { ...scoped, checkMount: 'no' }).values.mountpoint, undefined)
  for (const path of ['/', '/部署/数据库', '/' + 'a'.repeat(255)])
    assert.equal(operation('node', { ...scoped, mountpoint: path }).values.mountpoint, path)
  for (const path of [
    '',
    ' /data',
    '/data ',
    '/../data',
    '/one/',
    '/data/*',
    '/data,/other',
    '/proc/./mounts',
    '/' + 'a'.repeat(256),
  ])
    assert.throws(() => operation('node', { ...scoped, mountpoint: path }), /挂载点/)
  for (const key of ['minMemoryPercent', 'minSpacePercent', 'minInodesPercent']) {
    for (const value of ['-1', '0', '1.1', '101', '1e1', '00', 'Infinity', ''])
      assert.throws(() => operation('node', { ...scoped, [key]: value }), /1 至 100/)
  }
  for (const url of [
    'http://remote.example/metrics',
    'https://metrics.example/?collect[]=cpu',
    'https://metrics.example/%76olume',
  ])
    assert.throws(() => operation('node', { ...scoped, url }), /指标地址/)
  for (const key of ['mountpoint', 'minSpacePercent', 'command', 'collector', 'bearer']) {
    const imported = structuredClone(previous)
    imported.changes[0]!.values[key] = 'private'
    assert.throws(() => normalizePlan(imported), /隐藏字段/)
  }
})

test('replacing a combined check requires a deliberate scope decision and never exposes the target through inventory', (t) => {
  const { project } = fixture(t)
  const initial = makePlan(connectionInventory(project), [
    operation('node', { ...scoped, environment: 'stage' }),
  ])
  const current = compileConnections(project, initial)
  assert.deepEqual(current.review.issues, [])
  const inv = connectionInventory(current.updated)
  const existing = inv.installed.find((i) => i.key === 'resource/node')!
  assert.equal(existing.checksMount, true)
  assert.match(existing.label, /内存和挂载点/)
  assert.doesNotMatch(JSON.stringify(inv), /var\/lib|node.example|VO_ONE_NODE|minSpacePercent/)
  const replacement = (values: Record<string, string>) =>
    makePlan(inv, [
      draft(templateFor('node')!, { ...fields.node, environment: 'stage', ...values }, existing),
    ])
  assert.throws(() => compileConnections(current.updated, replacement({})), /明确选择检查范围/)
  const change = compileConnections(
    current.updated,
    replacement({ ...scoped, minSpacePercent: '25' }),
  )
  const changed = change.updated.resources.find((r) => r.type === 'node')!
  assert.equal(changed.capacity?.minSpacePercent, 25)
  const removed = compileConnections(current.updated, replacement({ checkMount: 'no' }))
  assert.deepEqual(removed.review.issues, [])
  assert.equal(removed.updated.resources.find((r) => r.type === 'node')!.capacity, undefined)
  assert.match(
    connectionInventory(removed.updated).installed.find((i) => i.key === existing.key)!.label,
    /仅内存/,
  )
})

test('capacity and scheduling cannot substitute for an independent production business check', (t) => {
  const { project } = fixture(t)
  const build = (checks: string) =>
    compileConnections(
      project,
      makePlan(connectionInventory(project), [
        operation('quality'),
        operation('runtime'),
        operation('webhook', { checks }),
        operation('http'),
        operation('node', scoped),
        operation('monitor', { id: 'node' }),
      ]),
    )
  assert.match(build('version,node').review.issues.join(' '), /独立业务检查/)
  assert.deepEqual(build('version,node,api').review.issues, [])
})

test('HOST example reviews the mount and minima, protects approval, activates with a private token and rolls back', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vo-gateways-capacity-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'instance')
  const paths = initialize({ project: 'HOST', name: 'Orders', owner: 'Owner', directory: dir })
  const current = () => fromFile(paths.config, paths.secrets).projects[0]!
  const request = {
    from: fileURLToPath(
      new URL('../deploy/examples/node-capacity.connections.json', import.meta.url),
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
  const edited = normalizePlan(JSON.parse(source))
  edited.changes[1]!.values.minSpacePercent = '25'
  const alternate = { from: join(root, 'edited.json') }
  writeFileSync(alternate.from, JSON.stringify(edited), { mode: 0o600 })
  assert.notEqual(planChanges(dir, alternate).approval, review.approval)
  assert.throws(() => activateChanges(dir, alternate, review.approval))
  const result = activateChanges(dir, request, review.approval)
  const project = current()
  const node = project.resources.find((r) => r.type === 'node')!
  assert.deepEqual(node.capacity, { ...defaults, mountpoint: '/' })
  assert.equal(
    review.destinations.find((r) => r.key === 'resource/orders-volume')?.destination,
    node.url,
  )
  assert.deepEqual(review.policies.find((p) => p.key === 'resource/orders-volume')?.after, {
    type: 'node',
    environment: 'stage',
    capacity: node.capacity,
    resourceRevision: resourceRevision(node),
  })
  assert.equal(project.monitors?.[0]?.id, node.id)
  assert.deepEqual(project.dependencies?.[0]?.dependsOn, [node.id])
  assert.deepEqual(project.environments[0]?.checks, ['orders-ready', node.id])
  assert.doesNotMatch(JSON.stringify([review, result]), /test-only-/)
  const rollback = { revision: result.history }
  activateChanges(dir, rollback, planChanges(dir, rollback).approval)
  assert.deepEqual(current().resources, [])
  assert.deepEqual(current().environments, [])
})
