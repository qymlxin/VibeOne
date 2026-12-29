import test from 'node:test'
import assert from 'node:assert/strict'
import { assessObject, storageBytes } from '../apps/server/kube-checks.ts'
import { objectKinds, objectProof, type ObjectKind } from '../packages/contracts/kube-objects.ts'
import { bodyFor, targetFor } from './kube-objects-fixture.ts'

const now = Date.parse('2026-12-19T03:00:00Z')

function check(
  kind: ObjectKind,
  patch: Parameters<typeof bodyFor>[2],
  state: 'unknown' | 'unhealthy' | 'healthy' = 'unhealthy',
) {
  const target = targetFor(kind)
  const reading = assessObject(target, bodyFor(target, now, patch), now)
  assert.equal(reading.status, state, JSON.stringify({ kind, patch, reading }))
  if (state === 'healthy') {
    assert.equal(reading.kubeObject?.kind, kind)
    assert.deepEqual(objectProof.parse(reading.kubeObject), reading.kubeObject)
  } else assert.equal(reading.kubeObject, undefined)
  assert.doesNotMatch(JSON.stringify(reading), /private-|bbe88fd3/)
  return reading
}

test('all four Kubernetes objects require an exact non-deleting identity and discard upstream details', () => {
  for (const kind of objectKinds) {
    check(kind, {}, 'healthy')
    const target = targetFor(kind)
    const body = bodyFor(target, now)
    for (const bad of [
      null,
      [],
      {},
      'bad',
      { ...body, apiVersion: 'apps/v2' },
      { ...body, kind: 'Pod' },
      { ...body, metadata: undefined },
      { ...body, spec: null },
      { ...body, status: undefined },
    ])
      assert.equal(assessObject(target, bad, now).status, 'unknown')
    for (const metadata of [
      { name: 'private-other' },
      { namespace: 'other' },
      { uid: 'ebb1277a-2405-485b-9ac3-3b5981ba114e' },
      { resourceVersion: '' },
      { deletionTimestamp: '2026-12-18T09:00:00Z' },
    ])
      check(kind, { metadata }, 'unknown')
    for (const status of [
      { observedGeneration: 4 },
      { observedGeneration: 6 },
      { conditions: [{ type: 'Mystery', status: 'Unknown' }] },
      { conditions: [{ type: 'Mystery', status: 'False' }] },
    ])
      check(kind, { status }, 'unknown')
  }
})

test('controller decisions require completed revisions, ready updated instances and positive counts', () => {
  for (const kind of ['StatefulSet', 'DaemonSet'] as const) {
    check(kind, { status: { observedGeneration: undefined } }, 'unknown')
    check(kind, { metadata: { generation: 0 }, status: { observedGeneration: 0 } }, 'unknown')
  }
  for (const key of [
    'replicas',
    'readyReplicas',
    'availableReplicas',
    'currentReplicas',
    'updatedReplicas',
  ]) {
    check('StatefulSet', { status: { [key]: 1 } })
    check('StatefulSet', { status: { [key]: -1 } }, 'unknown')
  }
  check('StatefulSet', { spec: { replicas: 0 } })
  check('StatefulSet', { status: { currentRevision: undefined } }, 'unknown')
  check('StatefulSet', { status: { currentRevision: 'old' } })
  for (const key of [
    'currentNumberScheduled',
    'updatedNumberScheduled',
    'numberReady',
    'numberAvailable',
    'numberMisscheduled',
    'numberUnavailable',
  ]) {
    check('DaemonSet', { status: { [key]: 1 } })
    check('DaemonSet', { status: { [key]: '3' } }, 'unknown')
  }
  check('DaemonSet', { status: { desiredNumberScheduled: 0 } })
  check('DaemonSet', { status: { numberMisscheduled: undefined } }, 'unknown')
})

test('Job terminal conditions, outstanding work and age boundaries are rechecked separately', () => {
  const complete = { type: 'Complete', status: 'True' }
  const ts = (n: number) => new Date(now + n).toISOString()
  check('Job', { spec: { suspend: true } })
  check('Job', { spec: { completions: 2 } })
  check('Job', { spec: { managedBy: 'custom-controller' } }, 'unknown')
  for (const type of ['Suspended', 'Failed', 'FailureTarget'])
    check('Job', { status: { conditions: [complete, { type, status: 'True' }] } })
  for (const status of [
    { conditions: [] },
    { conditions: [{ type: 'SuccessCriteriaMet', status: 'True' }] },
    { failedIndexes: '0' },
    { active: 1 },
    { ready: 1 },
    { terminating: 1 },
    { succeeded: 0 },
    { startTime: ts(-3601000), completionTime: ts(-3600001) },
  ])
    check('Job', { status })
  for (const status of [
    { conditions: [complete, complete] },
    { conditions: [{ type: 'Complete', status: 'Unknown' }] },
    { conditions: [complete, { type: 'SuccessCriteriaMet', status: 'False' }] },
    { uncountedTerminatedPods: { failed: ['private-task'] } },
    { startTime: undefined },
    { completionTime: undefined },
    { completionTime: ts(1) },
    { startTime: ts(1) },
    { completionTime: 'bad' },
  ])
    check('Job', { status }, 'unknown')
  const boundary = check(
    'Job',
    { status: { startTime: ts(-3601000), completionTime: ts(-3600000), failed: 1 } },
    'healthy',
  )
  assert.match(boundary.summary, /2026-12-19 02:00:00 UTC 完成/)
  check('Job', { spec: { completions: null }, status: { succeeded: 7 } }, 'healthy')
})

test('PVC capacity, access, resize and volume attribute conflicts cannot pass', () => {
  const kind = 'PersistentVolumeClaim'
  for (const status of [
    { phase: 'Pending' },
    { phase: 'Lost' },
    { accessModes: ['ReadOnlyMany'] },
    { capacity: { storage: '1G' } },
    { allocatedResources: { storage: '2Gi' } },
    { allocatedResourceStatuses: { storage: 'NodeResizePending' } },
    { modifyVolumeStatus: { status: 'Pending' } },
    { conditions: [{ type: 'FileSystemResizePending', status: 'True' }] },
  ])
    check(kind, { status })
  check(kind, { spec: { volumeAttributesClassName: 'private-change' } })
  check(kind, { spec: { volumeName: undefined } }, 'unknown')
  for (const status of [
    { phase: 'Unknown' },
    { capacity: undefined },
    { accessModes: ['Invalid'] },
    { capacity: { storage: '-1Gi' } },
    { conditions: [{ type: 'Resizing', status: 'Unknown' }] },
  ])
    check(kind, { status }, 'unknown')
  check(
    kind,
    {
      status: {
        conditions: [{ type: 'Resizing', status: 'False' }],
        capacity: { storage: '1.5Gi' },
      },
    },
    'healthy',
  )
})

test('storage quantities use exact integral byte arithmetic within signed int64', () => {
  for (const [v, n] of [
    ['0.5Gi', 536870912n],
    ['1.5Gi', 1610612736n],
    ['1024Mi', 1073741824n],
    ['1e3', 1000n],
    ['10E-1', 1n],
    ['1k', 1000n],
    ['1E', 1000000000000000000n],
    ['1000M', 1000000000n],
    ['9223372036854775807', 9223372036854775807n],
  ] as const)
    assert.equal(storageBytes(v), n, v)
  for (const v of [
    '',
    '1K',
    '1.2Ki',
    '-1',
    '0',
    '1e-2',
    '1e1000',
    '1e99',
    '42.0001',
    '9223372036854775808',
    '10000Ei',
    'garbage',
  ])
    assert.equal(storageBytes(v), undefined, v)
})
