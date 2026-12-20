// Emit resources only. A disposable cluster administrator creates these separately.
import { validDigest } from '../packages/contracts/images.ts'

export const k3sLab = {
  namespace: 'vo-deployment-lab',
  deployment: 'vo-orders',
  container: 'api',
  repository: '127.0.0.1:5050/vo/orders',
  address: '10.43.0.149',
  port: 8080,
  kubernetes: 'https://127.0.0.1:6443',
  marker: 'delivery.vibeone.io/lab',
  markerValue: 'isolated-k3s',
} as const

function principal(name: string, verbs: string[]) {
  const { namespace, deployment } = k3sLab
  const metadata = { name, namespace }
  const apiGroup = 'rbac.authorization.k8s.io'
  const apiVersion = apiGroup + '/v1'
  return [
    { apiVersion: 'v1', kind: 'ServiceAccount', metadata, automountServiceAccountToken: false },
    {
      apiVersion,
      kind: 'Role',
      metadata,
      rules: [
        { apiGroups: ['apps'], resources: ['deployments'], resourceNames: [deployment], verbs },
      ],
    },
    {
      apiVersion,
      kind: 'RoleBinding',
      metadata,
      subjects: [{ kind: 'ServiceAccount', name, namespace }],
      roleRef: { apiGroup, kind: 'Role', name },
    },
  ]
}

export function deploymentFixture(oldDigest: string) {
  if (!validDigest(oldDigest)) throw Error('Expected a single sha256 digest')
  const { namespace, deployment, container, address, port, repository, marker, markerValue } =
    k3sLab
  const metadata = { name: deployment, namespace }
  const labels = { app: deployment }
  return {
    apiVersion: 'v1',
    kind: 'List',
    items: [
      ...principal('vo-reader', ['get']),
      ...principal('vo-receiver', ['get', 'patch']),
      {
        apiVersion: 'v1',
        kind: 'Service',
        metadata,
        spec: {
          type: 'ClusterIP',
          clusterIP: address,
          selector: labels,
          ports: [{ name: 'http', port, targetPort: port }],
        },
      },
      {
        apiVersion: 'apps/v1',
        kind: 'Deployment',
        metadata: { ...metadata, annotations: { [marker]: markerValue } },
        spec: {
          replicas: 1,
          minReadySeconds: 2,
          progressDeadlineSeconds: 90,
          strategy: { type: 'RollingUpdate', rollingUpdate: { maxUnavailable: 0, maxSurge: 1 } },
          selector: { matchLabels: labels },
          template: {
            metadata: { labels },
            spec: {
              automountServiceAccountToken: false,
              terminationGracePeriodSeconds: 3,
              securityContext: {
                runAsNonRoot: true,
                runAsUser: 65532,
                runAsGroup: 65532,
                seccompProfile: { type: 'RuntimeDefault' },
              },
              containers: [
                {
                  name: container,
                  image: repository + '@' + oldDigest,
                  imagePullPolicy: 'Never',
                  ports: [{ containerPort: port, name: 'http' }],
                  securityContext: {
                    readOnlyRootFilesystem: true,
                    allowPrivilegeEscalation: false,
                    capabilities: { drop: ['ALL'] },
                  },
                  readinessProbe: {
                    httpGet: { path: '/', port },
                    periodSeconds: 2,
                    timeoutSeconds: 1,
                  },
                  resources: {
                    requests: { cpu: '5m', memory: '4Mi' },
                    limits: { cpu: '200m', memory: '32Mi' },
                  },
                },
              ],
            },
          },
        },
      },
    ],
  }
}

if (import.meta.main) {
  const oldDigest = process.argv[2]
  if (!oldDigest || process.argv.length !== 3 || !validDigest(oldDigest))
    throw Error('Expected one pinned digest for the offline image')
  console.log(JSON.stringify(deploymentFixture(oldDigest), null, 2))
}
