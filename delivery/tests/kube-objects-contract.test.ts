import test from 'node:test'
import assert from 'node:assert/strict'
import {
  clusterOrigin,
  jobIsCurrent,
  objectKinds,
  objectProof,
  objectRoute,
  objectTarget,
} from '../packages/contracts/kube-objects.ts'
const identity = {
  namespace: 'orders',
  name: 'edge-0',
  uid: 'a8f69535-e58c-487f-a0b2-0557003fbbb8',
}

test('named Kubernetes checks only accept exact HTTPS origins and one fixed namespaced API path', () => {
  assert.equal(clusterOrigin.parse('https://cluster.example:6443/'), 'https://cluster.example:6443')
  assert.equal(clusterOrigin.parse('https://[::1]:6443'), 'https://[::1]:6443')
  for (const url of [
    'bad',
    'https://cluster.example:65536',
    'http://127.0.0.1:8080',
    'https://name:pass@cluster.example',
    'https://cluster.example/?token=abc',
    'https://cluster.example/api',
    'https://cluster.example/../',
    'https://cluster.example/#',
    'https://*:444',
    'https://cluster.example:0',
    'file:///tmp/api',
  ])
    assert.equal(clusterOrigin.safeParse(url).success, false, url)
  const paths = objectKinds.map(
    (kind) => objectRoute(objectTarget.parse({ ...identity, kind })).path,
  )
  assert.deepEqual(paths, [
    '/apis/apps/v1/namespaces/orders/statefulsets/edge-0',
    '/apis/apps/v1/namespaces/orders/daemonsets/edge-0',
    '/apis/batch/v1/namespaces/orders/jobs/edge-0',
    '/api/v1/namespaces/orders/persistentvolumeclaims/edge-0',
  ])
  for (const kind of objectKinds) {
    for (const patch of [
      { namespace: '../ops' },
      { namespace: 'kube.system' },
      { namespace: '*' },
      { name: '../all' },
      { name: 'edge?watch=1' },
      { name: 'pod/exec' },
      { name: 'a..b' },
      { name: '*' },
      { uid: undefined },
      { uid: 'arbitrary' },
      { kind: 'Secret' },
      { kind: 'Pod' },
      { kind: 'Deployment' },
      { kind: '__proto__' },
      { path: '/api' },
      { command: 'list' },
      { labelSelector: '*' },
      { watch: true },
      { token: 'value' },
    ]) {
      assert.equal(
        objectTarget.safeParse({ ...identity, kind, ...patch }).success,
        false,
        JSON.stringify(patch),
      )
    }
    if (kind !== 'Job')
      assert.equal(objectTarget.safeParse({ ...identity, kind, maxAgeMinutes: 60 }).success, false)
  }
  const job = objectTarget.parse({ ...identity, kind: 'Job' })
  assert.ok(job.kind === 'Job' && job.maxAgeMinutes === 60)
  for (const maxAgeMinutes of [0, 1.5, 10081, '60'])
    assert.equal(objectTarget.safeParse({ ...identity, kind: 'Job', maxAgeMinutes }).success, false)
})

test('public Kubernetes proof is aggregate only and a Job timestamp cannot exceed the configured window', () => {
  const job = {
    kind: 'Job',
    startedAt: '2026-10-15T09:00:00Z',
    completedAt: '2026-10-15T09:01:00Z',
    maxAgeMinutes: 60,
    succeeded: 1,
  } as const
  assert.equal(
    objectProof.safeParse({
      kind: 'PersistentVolumeClaim',
      requestedBytes: 'bad',
      capacityBytes: '1',
    }).success,
    false,
  )
  const completed = Date.parse(job.completedAt)
  assert.equal(jobIsCurrent(job, completed - 1), false)
  assert.equal(jobIsCurrent(job, completed + 3600000), true)
  assert.equal(jobIsCurrent(job, completed + 3600001), false)
  for (const proof of [
    job,
    { kind: 'StatefulSet', generation: 5, replicas: 4 },
    { kind: 'DaemonSet', generation: 7, nodes: 3 },
    { kind: 'PersistentVolumeClaim', requestedBytes: '2048', capacityBytes: '4096' },
  ]) {
    assert.deepEqual(objectProof.parse(proof), proof)
    assert.equal(objectProof.safeParse({ ...proof, name: 'sensitive' }).success, false)
  }
  assert.equal(objectProof.safeParse({ ...job, startedAt: '2026-10-15T09:01:01Z' }).success, false)
  assert.equal(
    objectProof.safeParse({
      kind: 'PersistentVolumeClaim',
      requestedBytes: '4096',
      capacityBytes: '2048',
    }).success,
    false,
  )
})
