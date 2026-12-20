import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  describe,
  cluster,
  outcome,
  matchesChange,
  prepare,
  Declined,
  unchanged,
} from '../apps/deployer/cluster.ts'
import type { Entry } from '../apps/deployer/journal.ts'
import {
  config,
  current,
  next,
  object,
  order,
  rollback,
  secrets,
  update,
} from './deployer-fixture.ts'

test('inspection returns only a pinned fallback and counts for a healthy configured workload', () => {
  const data = object()
  assert.deepEqual(describe(config, data), {
    artifact: order().fallback,
    generation: 5,
    availableReplicas: 2,
  })
  data.status.readyReplicas = 1
  assert.throws(() => describe(config, data), Declined)
  data.status.readyReplicas = 2
  data.spec.template.spec.containers[1]!.image = 'registry.example/shop/orders:latest'
  assert.throws(() => describe(config, data), Declined)
  data.spec.template.spec.containers[1]!.image = current
  data.metadata.uid = randomUUID()
  assert.throws(() => describe(config, data), Declined)
})
test('the only mutation tests the object and selected container at its actual index', async () => {
  const job = order(),
    data = object()
  const { change, patch } = prepare(config, job, data)
  const path = '/spec/template/spec/containers/1'
  assert.deepEqual(patch, [
    { op: 'test', path: '/metadata/uid', value: config.image.uid },
    { op: 'test', path: '/metadata/resourceVersion', value: '70' },
    { op: 'test', path: path + '/name', value: 'api' },
    { op: 'test', path: path + '/image', value: current },
    { op: 'replace', path: path + '/image', value: next },
    { op: 'add', path: '/metadata/annotations/delivery.vibeone.io~1attempt', value: job.attempt },
  ])
  assert.deepEqual(change, { generation: 5, resourceVersion: '70', previous: current, next })
  const clean = { ...data, metadata: { ...data.metadata, annotations: undefined } }
  assert.deepEqual(prepare(config, job, clean).patch.at(-1), {
    op: 'add',
    path: '/metadata/annotations',
    value: { 'delivery.vibeone.io/attempt': job.attempt },
  })
  let reads = 0,
    writes = 0
  const api = cluster(config, secrets, async (url, options) => {
    assert.equal(
      url,
      'https://api.cluster.example:6443/apis/apps/v1/namespaces/shop/deployments/orders',
    )
    assert.equal(options!.redirect, 'error')
    const headers = new Headers(options!.headers)
    assert.equal(headers.get('authorization'), 'Bearer ' + secrets().token)
    if (options!.method === 'GET') {
      reads++
      assert.equal(options!.body, undefined)
      return Response.json(data)
    }
    writes++
    assert.equal(options!.method, 'PATCH')
    assert.equal(headers.get('content-type'), 'application/json-patch+json')
    assert.deepEqual(JSON.parse(String(options!.body)), patch)
    return Response.json({ private: 'unused' }, { status: 409 })
  })
  await api.read()
  await assert.rejects(api.patch(patch), Declined)
  assert.deepEqual([reads, writes], [1, 1])
  const timeout = cluster(config, secrets, async () => new Response(null, { status: 503 }))
  await assert.rejects(timeout.patch(patch), (e) => !(e instanceof Declined))
})
test('preflight refuses another UID, a paused or incomplete deployment and a changed live image', () => {
  const job = order()
  for (const modify of [
    (d: ReturnType<typeof object>) => (d.metadata.uid = randomUUID()),
    (d: ReturnType<typeof object>) => (d.metadata.name = 'shadow'),
    (d: ReturnType<typeof object>) => (d.metadata.namespace = 'other'),
    (d: ReturnType<typeof object>) => (d.spec.replicas = 0),
    (d: ReturnType<typeof object>) => (d.spec.paused = true),
    (d: ReturnType<typeof object>) => (d.status.availableReplicas = 1),
    (d: ReturnType<typeof object>) => (d.spec.template.spec.containers[1]!.image = next),
    (d: ReturnType<typeof object>) => (d.spec.template.spec.containers[0]!.name = 'api'),
  ]) {
    const d = object()
    modify(d)
    assert.throws(() => prepare(config, job, d), Declined)
  }
})
test('only the same applied attempt, generation and image permit success or approved rollback', () => {
  const data = object(),
    job = order()
  const { change } = prepare(config, job, data)
  const entry: Entry = { state: 'settled', job, change, at: 'now', updatedAt: 'now' }
  assert.equal(unchanged(config, entry, data), false)
  data.metadata.resourceVersion = '71'
  assert.equal(unchanged(config, entry, data), true)
  assert.equal(outcome(config, entry, data), 'drift')
  update(data, job.attempt)
  assert.equal(unchanged(config, entry, data), false)
  assert.equal(outcome(config, entry, data), 'ready')
  const back = rollback(job)
  assert.throws(() => prepare(config, back, data), Declined)
  assert.throws(() => prepare(config, { ...back, release: randomUUID() }, data, entry), Declined)
  assert.throws(() => prepare(config, { ...back, artifact: job.artifact }, data, entry), Declined)
  data.status.updatedReplicas = 1
  assert.equal(outcome(config, entry, data), 'progressing')
  data.status.conditions = [
    { type: 'Progressing', status: 'False', reason: 'ProgressDeadlineExceeded' },
  ]
  assert.equal(outcome(config, entry, data), 'deadline')
  data.status.observedGeneration = 5
  assert.equal(outcome(config, entry, data), 'progressing')
  assert.equal(prepare(config, back, data, entry).change.next, current)
  data.metadata.annotations['delivery.vibeone.io/attempt'] = randomUUID()
  assert.throws(() => prepare(config, back, data, entry), Declined)
  assert.equal(matchesChange(config, entry, data), false)
  data.metadata.annotations['delivery.vibeone.io/attempt'] = job.attempt
  data.metadata.generation++
  assert.throws(() => prepare(config, back, data, entry), Declined)
  assert.equal(outcome(config, entry, data), 'drift')
})
