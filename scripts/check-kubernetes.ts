import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// Offline only. Use kubectl's own YAML reader on each rendered object.
function kubectl(args: string[], input?: string) {
  return execFileSync('kubectl', ['--kubeconfig=/dev/null', ...args], {
    input,
    encoding: 'utf8',
    cwd: fileURLToPath(new URL('..', import.meta.url)),
  })
}
const rendered = kubectl(['kustomize', 'deploy/kubernetes'])
const manifests = rendered
  .trim()
  .split(/^---\s*$/m)
  .filter((doc) => doc.trim())
  .map((doc) =>
    JSON.parse(
      kubectl(['patch', '--local', '--type=merge', '-p', '{}', '-f', '-', '-o', 'json'], doc),
    ),
  )
assert.equal(manifests.length, 3)
const byKind = (kind: string) => {
  const matches = manifests.filter((doc) => doc.kind === kind)
  assert.equal(matches.length, 1, kind)
  return matches[0].spec
}
const service = byKind('Service')
const workload = byKind('Deployment')
const claim = byKind('PersistentVolumeClaim')
const pod = workload.template.spec
const [server] = pod.containers
assert.deepEqual(service.selector, workload.template.metadata.labels)
assert.equal(service.type, 'ClusterIP')
assert.equal(
  pod.enableServiceLinks,
  false,
  'The Service may otherwise inject a tcp:// VIBEONE_PORT',
)
assert.equal(pod.automountServiceAccountToken, false)
assert.equal(pod.securityContext.runAsNonRoot, true)
assert.equal(server.securityContext.readOnlyRootFilesystem, true)
assert.equal(server.securityContext.allowPrivilegeEscalation, false)
assert.deepEqual(server.securityContext.capabilities.drop, ['ALL'])
const [port] = server.ports
assert.equal(port.name, service.ports[0].targetPort)
assert.equal(port.name, server.readinessProbe.httpGet.port)
assert.equal(port.name, server.livenessProbe.httpGet.port)
const env = server.env.filter((entry: { name: string }) => entry.name === 'VIBEONE_PORT')
assert.deepEqual(env, [{ name: 'VIBEONE_PORT', value: String(port.containerPort) }])
assert.equal(workload.replicas, 1)
assert.equal(workload.strategy.type, 'Recreate')
assert.deepEqual(claim.accessModes, ['ReadWriteOncePod'])
console.log(
  'Kustomize base • port, service discovery, single writer and container constraints passed',
)
