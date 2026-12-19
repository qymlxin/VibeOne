import assert from 'node:assert/strict'
import test from 'node:test'
import type { Environment } from '../packages/contracts/model.ts'
import { impact, manualState, type Asset } from '../packages/contracts/topology.ts'
import { fixture } from './fixtures.ts'
import { workspace } from '../apps/server/views.ts'
import { Runs } from '../apps/server/runs.ts'
import { ChatConnections } from '../apps/server/chat.ts'

const resource = (id: string, ...dependsOn: string[]): Asset => ({
  id,
  dependsOn,
  type: 'http',
  owner: 'Platform',
  name: id,
  environment: 'main',
})
const config = (id: string) => ({
  id,
  type: 'http',
  url: 'https://internal.example/' + id,
  owner: 'Platform',
  name: id,
  environment: 'main',
})
const env = (id: string, ...checks: string[]): Environment => ({
  id,
  name: id,
  production: false,
  checks,
  delivery: 'manual',
})
test('reverse traversal finds stable shortest release paths and suppresses duplicates even through cycles', () => {
  const resources = [
    resource('edge', 'api', 'other'),
    resource('api', 'store'),
    resource('store', 'api'),
    resource('other', 'store'),
    resource('mobile', 'edge'),
    resource('independent'),
  ]
  const graph = impact(
    resources,
    [
      env('one', 'mobile', 'api', 'edge'),
      env('two', 'other', 'store'),
      env('three', 'independent'),
    ],
    'store',
  )!
  assert.deepEqual(
    graph.inputs.map((r) => r.id),
    ['api'],
  )
  assert.deepEqual(
    graph.direct.map((r) => r.id),
    ['api', 'other'],
  )
  assert.deepEqual(
    graph.all.map((r) => r.id),
    ['api', 'other', 'edge', 'mobile'],
  )
  assert.deepEqual(
    graph.environments.map((e) => [e.env.id, e.first]),
    [
      ['one', 'api'],
      ['two', 'store'],
    ],
  )
  assert.deepEqual(
    graph.path('mobile').map((r) => r.id),
    ['mobile', 'edge', 'api', 'store'],
  )
  assert.deepEqual(
    graph.path('store').map((r) => r.id),
    ['store'],
  )
  assert.deepEqual(graph.path('independent'), [])
  assert.equal(impact(resources, [], 'missing'), undefined)
})
test('a long loop uses a visited set, iterative paths and distinct count', () => {
  const rows = Array.from({ length: 500 }, (_, i) => resource('api' + i, 'api' + ((i + 1) % 500)))
  const graph = impact(rows, [env('edge', 'api1')], 'api0')!
  assert.equal(graph.all.length, 499)
  assert.equal(graph.distance.get('api1'), 499)
  assert.equal(graph.path('api1').length, 500)
})
test('configuration admits cross-environment links only inside one project and workspace reads do not expose targets or start probes', (t) => {
  const resources = [config('api'), { ...config('db'), environment: 'shared' }]
  const rule = { id: 'api', dependsOn: ['db'] }
  for (const dependencies of [
    [rule, rule],
    [{ ...rule, id: 'gone' }],
    [{ ...rule, dependsOn: ['other'] }],
    [{ ...rule, dependsOn: ['api'] }],
    [{ ...rule, dependsOn: [] }],
    [{ ...rule, dependsOn: ['db', 'db'] }],
    [{ ...rule, secret: 'token' }],
  ])
    assert.throws(() => fixture(t, { resources, environments: [env('main', 'api')], dependencies }))
  const { store, project, member } = fixture(t, {
    resources,
    environments: [env('main', 'api')],
    dependencies: [rule],
  })
  const ctx = { store, project, member: member('viewer') }
  const ws = workspace(ctx, new Runs(store), new ChatConnections())
  assert.deepEqual(ws.resources[0]?.dependsOn, ['db'])
  assert.equal(ws.resources[0]?.manual, 'unchecked')
  assert.doesNotMatch(JSON.stringify(ws.resources), /internal\.example/)
  assert.equal(store.count(project.id, 'probe'), 0)
  assert.equal(store.count(project.id, 'incident'), 0)
})
test('report health honors missing records, clock skew and the exact ten-minute boundary', () => {
  const now = Date.parse('2026-12-01T00:10:00Z')
  const result = (age: number) =>
    manualState({ startedAt: new Date(now - age).toISOString(), status: 'healthy' }, now)
  assert.equal(manualState(undefined, now), 'unchecked')
  assert.equal(result(-1), 'stale')
  assert.equal(result(600000), 'healthy')
  assert.equal(result(600001), 'stale')
})
