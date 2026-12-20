import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { blankInstall, prepareInstall } from '../packages/contracts/install-values.ts'
import { checkClaimChart } from './check-claim-chart.ts'
import { localManifests } from './local-manifests.ts'

// Template locally with no Kubernetes context or Helm extensions. No install or cluster discovery.
const temp = mkdtempSync(join(tmpdir(), 'vibeone-helm-'))
const root = fileURLToPath(new URL('..', import.meta.url))
const chart = 'deploy/helm/vibeone'
const sample = 'deploy/examples/helm/values.json'
const config = {
  cwd: root,
  encoding: 'utf8' as const,
  env: {
    ...process.env,
    KUBECONFIG: '/dev/null',
    HELM_PLUGINS: join(temp, 'plugins'),
    HELM_CONFIG_HOME: temp,
    HELM_CACHE_HOME: temp,
    HELM_DATA_HOME: temp,
  },
}
function helm(args: string[], input?: string) {
  return execFileSync('helm', args, { ...config, input })
}
const run = (file: string, name = 'shop') => [
  'template',
  name,
  file,
  '--namespace',
  'order-tools',
  '--kube-version',
  '1.33.3',
  '--values',
  '-',
]
const { hostname, image } = JSON.parse(readFileSync(join(root, sample), 'utf8'))
const ingress = { kind: 'ingress', className: 'traefik', tlsSecret: 'desk-tls' }
const gateway = { kind: 'gateway', gateway: 'team-edge', listener: 'secure' }
const base = {
  ...blankInstall,
  hostname,
  image,
  method: 'helm',
  release: 'shop',
  namespace: 'order-tools',
  className: ingress.className,
  tlsSecret: ingress.tlsSecret,
  gateway: gateway.gateway,
  listener: gateway.listener,
}
function render(file: string, edge: string) {
  const form = {
    ...base,
    edge,
    ...(edge === 'internal'
      ? {}
      : {
          claim: 'orders',
          credentials: 'credentials',
          settings: 'settings',
          pullSecret: 'registry',
          revision: 'v2',
        }),
  }
  const result = prepareInstall(form)
  assert.ok('content' in result)
  if (edge === 'internal') assert.equal(result.content, readFileSync(join(root, sample), 'utf8'))
  const manifests = localManifests(helm(run(file), result.content))
  const byKind = (kind: string) => {
    const matches = manifests.filter((doc) => doc.kind === kind)
    assert.equal(matches.length, 1, kind)
    return matches[0].spec
  }
  assert.equal(manifests.length, edge === 'internal' ? 2 : 3)
  for (const doc of manifests) {
    assert.equal(doc.metadata.name, 'vo-shop')
    assert.equal(doc.metadata.labels['app.kubernetes.io/instance'], 'shop')
    assert.equal(doc.metadata.namespace, undefined)
  }
  const deployment = byKind('Deployment')
  const service = byKind('Service')
  const pod = deployment.template.spec
  assert.equal(deployment.replicas, 1)
  assert.equal(deployment.strategy.type, 'Recreate')
  assert.equal(
    deployment.template.metadata.annotations['vibeone.io/config-revision'],
    form.revision,
  )
  assert.deepEqual(service.selector, deployment.selector.matchLabels)
  assert.deepEqual(service.selector, deployment.template.metadata.labels)
  assert.equal(service.type, 'ClusterIP')
  assert.equal(service.ports[0].port, 80)
  assert.equal(pod.automountServiceAccountToken, false)
  assert.equal(pod.enableServiceLinks, false)
  assert.deepEqual(pod.securityContext, {
    runAsNonRoot: true,
    runAsUser: 1000,
    runAsGroup: 1000,
    fsGroup: 1000,
    seccompProfile: { type: 'RuntimeDefault' },
  })
  assert.deepEqual(pod.imagePullSecrets, form.pullSecret ? [{ name: form.pullSecret }] : undefined)
  assert.equal(pod.containers.length, 1)
  const [server] = pod.containers
  assert.equal(server.image, image)
  assert.equal(server.securityContext.readOnlyRootFilesystem, true)
  assert.equal(server.securityContext.allowPrivilegeEscalation, false)
  assert.deepEqual(server.securityContext.capabilities.drop, ['ALL'])
  assert.equal(server.ports[0].name, service.ports[0].targetPort)
  assert.equal(server.ports[0].containerPort, 4318)
  for (const [probe, path] of Object.entries({
    startupProbe: '/readyz',
    readinessProbe: '/readyz',
    livenessProbe: '/healthz',
  })) {
    assert.deepEqual(server[probe].httpGet, { port: 'http', path })
  }
  assert.deepEqual(server.env, [
    { name: 'VIBEONE_PORT', value: '4318' },
    { name: 'VIBEONE_ORIGIN', value: 'https://' + hostname },
    { name: 'VIBEONE_CONFIG', value: '/etc/vibeone/project.json' },
  ])
  const volume = (name: string) => pod.volumes.find((v: { name: string }) => v.name === name)
  assert.equal(volume('data').persistentVolumeClaim.claimName, form.claim)
  assert.equal(volume('config').configMap.name, form.settings)
  assert.equal(volume('secrets').secret.secretName, form.credentials)
  assert.equal(volume('secrets').secret.defaultMode, 0o440)
  if (edge === 'ingress') {
    const spec = byKind('Ingress')
    assert.equal(spec.ingressClassName, ingress.className)
    assert.deepEqual(spec.tls, [{ hosts: [hostname], secretName: ingress.tlsSecret }])
    assert.deepEqual(spec.rules, [
      {
        host: hostname,
        http: {
          paths: [
            {
              path: '/',
              pathType: 'Prefix',
              backend: { service: { name: 'vo-shop', port: { number: 80 } } },
            },
          ],
        },
      },
    ])
  } else if (edge === 'gateway') {
    const spec = byKind('HTTPRoute')
    assert.deepEqual(spec.hostnames, [hostname])
    assert.deepEqual(spec.parentRefs, [
      {
        group: 'gateway.networking.k8s.io',
        kind: 'Gateway',
        name: gateway.gateway,
        sectionName: gateway.listener,
      },
    ])
    assert.deepEqual(spec.rules, [
      {
        matches: [{ path: { type: 'PathPrefix', value: '/' } }],
        backendRefs: [{ name: 'vo-shop', port: 80 }],
      },
    ])
  }
}
try {
  helm(['lint', '--strict', chart, '-f', sample])
  helm(['package', chart, '-d', temp])
  const archive = readdirSync(temp).filter((f) => f.endsWith('.tgz'))
  assert.equal(archive.length, 1)
  const file = join(temp, archive[0]!)
  for (const edge of ['internal', 'ingress', 'gateway']) render(file, edge)
  const invalid = [
    { hostname: '' },
    { hostname: '*.corp.test' },
    { hostname: 'delivery.example' },
    { hostname: 'desk.corp.test/path' },
    { image: 'vibeone:local' },
    { image: 'team/' + image.split('/').at(-1) },
    { image: image.replace('.test/', '.test:65536/') },
    { image: image.replace('registry.corp.test', 'registry.example') },
    { image: image + '@tag' },
    { image: image.slice(0, -1) },
    { replicas: 2 },
    { token: 'unsuitable' },
    { claim: 'ns/other' },
    { settings: '../company' },
    { credentials: '' },
    { pullSecret: base.credentials },
    { revision: '{{ .Release.Name }}' },
    { route: { kind: 'other' } },
    { route: { kind: 'ingress' } },
    { route: { ...ingress, tlsSecret: base.credentials } },
    { route: ingress, pullSecret: ingress.tlsSecret },
    { route: { ...gateway, namespace: 'other' } },
    { route: { ...gateway, listener: '' } },
    { route: { kind: 'internal', tlsSecret: 'ignored' } },
  ]
  for (const values of invalid) {
    const result = spawnSync('helm', run(file), {
      ...config,
      input: JSON.stringify({ hostname, image, ...values }),
    })
    assert.equal(result.status, 1, 'Unexpected render for ' + JSON.stringify(values))
  }
  assert.equal(
    spawnSync('helm', run(file, 'shop.invalid'), {
      ...config,
      input: JSON.stringify({ hostname, image }),
    }).status,
    1,
  )
  console.log(
    'Helm • packaged chart, 3 routing modes, external storage, single writer and ' +
      (invalid.length + 1) +
      ' rejected configurations passed',
  )
  checkClaimChart(temp, helm, run, config)
} finally {
  rmSync(temp, { recursive: true, force: true })
}
