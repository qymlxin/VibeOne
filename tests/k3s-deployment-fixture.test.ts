import test from 'node:test'
import assert from 'node:assert/strict'
import { deploymentFixture, k3sLab } from '../scripts/k3s-deployment-fixture.ts'

test('K3s deployer fixtures bind two named roles, one restricted offline pod and one private Service', () => {
  for (const input of [
    'latest',
    'sha256:' + 'A'.repeat(64),
    'sha256:' + '1'.repeat(64) + '?query',
    'host/image',
  ])
    assert.throws(() => deploymentFixture(input))
  const old = 'sha256:' + 'a'.repeat(64)
  const data = JSON.parse(JSON.stringify(deploymentFixture(old)))
  assert.equal(data.items.length, 8)
  const { namespace, deployment, repository, marker, markerValue } = k3sLab
  for (const row of data.items) assert.equal(row.metadata.namespace, namespace)
  for (const [i, name, verbs] of [
    [0, 'vo-reader', ['get']],
    [3, 'vo-receiver', ['get', 'patch']],
  ] as const) {
    const [sa, role, binding] = data.items.slice(i, i + 3)
    const apiGroup = 'rbac.authorization.k8s.io'
    assert.equal(sa.automountServiceAccountToken, false)
    for (const row of [sa, role, binding]) assert.equal(row.metadata.name, name)
    assert.deepEqual(role.rules, [
      { apiGroups: ['apps'], resources: ['deployments'], resourceNames: [deployment], verbs },
    ])
    assert.deepEqual(binding.subjects, [{ kind: 'ServiceAccount', name, namespace }])
    assert.deepEqual(binding.roleRef, { apiGroup, kind: 'Role', name })
  }
  const [svc, app] = data.items.slice(6)
  assert.equal(svc.kind, 'Service')
  assert.equal(svc.spec.type, 'ClusterIP')
  assert.equal(svc.spec.clusterIP, '10.43.0.149')
  assert.equal(svc.spec.ports[0].port, 8080)
  assert.equal(app.kind, 'Deployment')
  assert.equal(app.metadata.name, 'vo-orders')
  assert.equal(app.metadata.annotations[marker], markerValue)
  assert.deepEqual(svc.spec.selector, app.spec.template.metadata.labels)
  assert.equal(app.spec.replicas, 1)
  assert.equal(app.spec.strategy.rollingUpdate.maxUnavailable, 0)
  const pod = app.spec.template.spec
  assert.equal(pod.automountServiceAccountToken, false)
  assert.equal(pod.securityContext.runAsNonRoot, true)
  assert.equal(pod.containers.length, 1)
  const c = pod.containers[0]
  assert.equal(c.command, undefined)
  assert.equal(c.args, undefined)
  assert.equal(c.name, 'api')
  assert.equal(c.image, repository + '@' + old)
  assert.equal(c.imagePullPolicy, 'Never')
  assert.equal(c.securityContext.readOnlyRootFilesystem, true)
  assert.deepEqual(c.readinessProbe.httpGet, { path: '/', port: 8080 })
})
