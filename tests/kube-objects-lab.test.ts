import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { labRead } from '../scripts/kubeobject-lab.ts'
import { targetFor, bodyFor } from './kube-objects-fixture.ts'

test('the object reader grants get on exactly four names in the isolated namespace', () => {
  const load = (file: string) =>
    JSON.parse(
      readFileSync(
        new URL('../deploy/examples/monitoring/objects-' + file + '.json', import.meta.url),
        'utf8',
      ),
    ).items
  const [account, role, binding, ...extras] = load('reader')
  assert.deepEqual(extras, [])
  assert.equal(account.kind, 'ServiceAccount')
  assert.equal(account.automountServiceAccountToken, false)
  const expected = { name: 'vo-reader', namespace: 'vo-object-lab' }
  for (const row of [account, role, binding]) assert.deepEqual(row.metadata, expected)
  assert.equal(role.kind, 'Role')
  assert.equal(binding.kind, 'RoleBinding')
  assert.deepEqual(binding.subjects, [{ kind: 'ServiceAccount', ...expected }])
  assert.deepEqual(binding.roleRef, {
    apiGroup: 'rbac.authorization.k8s.io',
    kind: 'Role',
    name: 'vo-reader',
  })
  assert.deepEqual(
    role.rules,
    [
      ['apps', 'statefulsets', 'vo-orders'],
      ['apps', 'daemonsets', 'vo-collector'],
      ['batch', 'jobs', 'vo-verify'],
      ['', 'persistentvolumeclaims', 'vo-data'],
    ].map(([group, resource, name]) => ({
      apiGroups: [group],
      resources: [resource],
      resourceNames: [name],
      verbs: ['get'],
    })),
  )
  const lab = load('lab')
  assert.equal(lab.length, 5)
  for (const row of lab) {
    assert.equal(row.metadata.namespace, expected.namespace)
    if (row.kind === 'Service') {
      assert.equal(row.spec.clusterIP, 'None')
      continue
    }
    if (row.kind === 'PersistentVolumeClaim') {
      assert.equal(row.spec.storageClassName, 'local-path')
      continue
    }
    assert.ok(['DaemonSet', 'StatefulSet', 'Job'].includes(row.kind))
    const pod = row.spec.template.spec
    assert.equal(pod.automountServiceAccountToken, false)
    assert.equal(pod.securityContext.runAsNonRoot, true)
    assert.equal(pod.containers.length, 1)
    const [container] = pod.containers
    assert.equal(container.image, 'localhost/vo-lab:busybox')
    assert.equal(container.imagePullPolicy, 'Never')
    assert.equal(container.securityContext.allowPrivilegeEscalation, false)
    assert.equal(container.securityContext.readOnlyRootFilesystem, true)
    assert.deepEqual(
      container.command,
      row.kind === 'Job' ? ['/bin/busybox', 'true'] : ['/bin/busybox', 'sleep', '7200'],
    )
    assert.equal(JSON.stringify(pod).includes('hostPath'), false)
  }
})
test('the lab skips non-listed names, kind swaps and other namespaces without any network request', async (t) => {
  const target = { ...targetFor('Job'), name: 'vo-verify', namespace: 'vo-object-lab' }
  const requests: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    requests.push(url)
    return Response.json(bodyFor(target), { headers: { date: new Date().toUTCString() } })
  })
  for (const other of [
    { ...target, name: 'not-allowlisted' },
    { ...target, namespace: 'other' },
    { ...target, name: 'vo-orders' },
    { ...target, name: 'vo-collector' },
  ])
    assert.equal(await labRead(other, 'bearer'), undefined)
  assert.equal(requests.length, 0)
  assert.equal((await labRead(target, 'bearer'))?.status, 'healthy')
  assert.deepEqual(requests, [
    'https://127.0.0.1:6443/apis/batch/v1/namespaces/vo-object-lab/jobs/vo-verify',
  ])
})
