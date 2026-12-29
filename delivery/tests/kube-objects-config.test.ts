import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { compileConnections, connectionInventory } from '../apps/server/connections.ts'
import { fromFile, initialize } from '../apps/server/instance.ts'
import { resourceRevision } from '../apps/server/probes.ts'
import { makePlan, normalizePlan, restorePlan } from '../packages/contracts/connections.ts'
import { objectKinds, objectRoute } from '../packages/contracts/kube-objects.ts'
import { planChanges, activateChanges } from '../scripts/connection-changes.ts'
import { fixture, testKey } from './fixtures.ts'
import { operation, simplePlan } from './connections-fixture.ts'
import { targetFor } from './kube-objects-fixture.ts'

test('direct configuration pins one named object with a separate read reference, canonical origin and revision', (t) => {
  const target = targetFor('Job')
  const base = {
    name: 'Test',
    owner: 'Ops',
    environment: 'stage',
    id: 'probe',
    type: 'kubeobject',
    url: 'https://api.example:6443',
    bearer: 'READ_OBJECT',
    target,
  }
  const setup = (patch: object = {}) =>
    fixture(t, { resources: [{ ...base, ...patch }] }).project.resources[0]!
  const valid = setup()
  assert.deepEqual(valid, base)
  assert.deepEqual(setup({ url: base.url + '/' }), valid)
  for (const patch of [
    { bearer: undefined },
    { bearer: 'inline value' },
    { url: base.url + '/apis' },
    { url: 'http://127.0.0.1:6443' },
    { target: { ...target, kind: 'Pod' } },
    { target: { ...target, namespace: '*' } },
    { target: { ...target, uid: undefined } },
    { target: { ...target, command: 'exec' } },
    { params: { watch: true } },
    { path: '/api' },
    { image: {} },
    { ca: 'private' },
    { rejectUnauthorized: false },
  ])
    assert.throws(() => setup(patch))
  for (const patch of [
    { bearer: 'OTHER' },
    { url: 'https://other.example' },
    { target: { ...target, name: 'other' } },
    { target: { ...target, maxAgeMinutes: 2 } },
    { target: { ...target, uid: '4cad66c7-808c-47b5-b1b1-701ee6d934ea' } },
  ])
    assert.notEqual(resourceRevision(valid), resourceRevision(setup(patch)))
})

test('object plans reject invisible settings and arbitrary API paths with a Job-only expiry policy', () => {
  const job = operation('kubeobject', { objectKind: 'Job' })
  assert.equal(job.values.maxAgeMinutes, '60')
  for (const patch of [
    { objectKind: 'Pod' },
    { namespace: 'Kube_Private' },
    { namespace: 'a'.repeat(64) },
    { objectName: '../../pods' },
    { uid: 'wrong' },
    { url: 'https://cluster.example/apis' },
    { url: 'http://127.0.0.1:6443' },
  ] as Record<string, string>[])
    assert.throws(() => operation('kubeobject', patch))
  for (const maxAgeMinutes of ['-1', '0', '1.5', '10081'])
    assert.throws(() => operation('kubeobject', { objectKind: 'Job', maxAgeMinutes }))
  for (const kind of objectKinds.filter((k) => k !== 'Job'))
    assert.equal(
      operation('kubeobject', { objectKind: kind, maxAgeMinutes: '7' }).values.maxAgeMinutes,
      undefined,
    )
  const plan = simplePlan('kubeobject'),
    entry = plan.changes[0]!
  for (const field of [
    'maxAgeMinutes',
    'selector',
    'watch',
    'command',
    'bearer',
    'token',
    'ca',
    'path',
    'query',
    'rejectUnauthorized',
  ])
    assert.throws(() =>
      normalizePlan({
        ...plan,
        changes: [{ ...entry, values: { ...entry.values, [field]: '60' } }],
      }),
    )
})

test('a managed runtime still needs an independent business signal when named object checks pass', (t) => {
  const { project } = fixture(t)
  const inv = connectionInventory(project)
  const build = (checks: string) =>
    compileConnections(
      project,
      makePlan(inv, [
        operation('quality'),
        operation('runtime'),
        operation('webhook', { checks }),
        operation('http'),
        operation('kubeobject'),
        operation('monitor', { id: 'orders-state' }),
      ]),
    )
  const invalid = build('version,orders-state')
  assert.match(invalid.review.issues.join(' '), /独立业务检查/)
  assert.throws(() => fixture(t, invalid.updated), /independent check/)
  const valid = build('version,api,orders-state')
  assert.deepEqual(valid.review.issues, [])
  assert.ok(
    valid.review.credentials.some(
      (x) => x.source === 'operator' && x.purpose.includes('orders-state'),
    ),
  )
})

test('the FLEET example reviews exact paths, creates four private operator references and rolls back offline', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vo-gateways-fleet-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'instance')
  const paths = initialize({ project: 'FLEET', name: 'Fleet', owner: 'Owner', directory: dir })
  const current = () => fromFile(paths.config, paths.secrets).projects[0]!
  const request = {
    from: fileURLToPath(
      new URL('../deploy/examples/kubernetes-objects.connections.json', import.meta.url),
    ),
  }
  assert.equal(
    restorePlan(connectionInventory(current()), readFileSync(request.from, 'utf8')).length,
    10,
  )
  const review = planChanges(dir, request)
  assert.deepEqual(review.issues, [])
  assert.equal(review.credentials.length, 4)
  assert.ok(review.credentials.every((x) => x.source === 'operator'))
  assert.equal(review.missing.length, 4)
  assert.throws(() => activateChanges(dir, request, review.approval), /private files/)
  for (const name of review.missing)
    writeFileSync(join(paths.secrets, name), testKey(name), { mode: 0o600 })
  const result = activateChanges(dir, request, review.approval)
  const project = current()
  assert.deepEqual(
    project.monitors?.map((x) => x.id),
    ['orders-state', 'orders-agents', 'orders-data'],
  )
  const named = project.resources.filter((x) => x.type === 'kubeobject')
  assert.deepEqual(
    named.map((x) => x.target.kind),
    objectKinds,
  )
  for (const r of named) {
    const key = 'resource/' + r.id
    assert.equal(
      review.destinations.find((x) => x.key === key)?.destination,
      r.url + objectRoute(r.target).path,
    )
    assert.deepEqual(review.policies.find((x) => x.key === key)?.after, {
      type: 'kubeobject',
      environment: 'stage',
      target: r.target,
    })
    assert.ok(review.missing.includes(r.bearer))
  }
  const inventory = connectionInventory(project)
  assert.doesNotMatch(
    JSON.stringify(inventory),
    /cluster\.example|cf379db1|orders-db|VO_FLEET_KUBEOBJECT/,
  )
  assert.doesNotMatch(JSON.stringify([review, result]), /test-only-/)
  const rollback = { revision: result.history }
  activateChanges(dir, rollback, planChanges(dir, rollback).approval)
  assert.deepEqual(current().resources, [])
  assert.deepEqual(current().environments, [])
})
