import { randomUUID } from 'node:crypto'
import type { Deployment } from '../packages/plugin-sdk/src/delivery.ts'
import { receiverConfig } from '../apps/deployer/settings.ts'
import { testKey } from './fixtures.ts'
import { artifact } from './build-fixture.ts'
export const origin = 'https://delivery.example'
export const config = receiverConfig.parse({
  project: 'ONE',
  environment: 'live',
  workspace: origin,
  kubernetes: 'https://api.cluster.example:6443',
  image: {
    package: 'orders',
    namespace: 'shop',
    deployment: 'orders',
    container: 'api',
    uid: randomUUID(),
    repository: 'registry.example/shop/orders',
  },
})
export const secrets = () => ({
  receiptKey: testKey('REPLY'),
  token: testKey('CLUSTER'),
  signingKey: testKey('SIGN'),
})
export const current = config.image.repository + '@sha256:' + 'a'.repeat(64)
export const next = config.image.repository + '@sha256:' + 'c'.repeat(64)
export function order(): Deployment {
  const { project, environment, image } = config
  return {
    project,
    environment,
    image,
    attempt: randomUUID(),
    release: randomUUID(),
    requirement: 'ONE-1',
    action: 'deploy',
    artifact,
    fallback: 'pkg:oci/orders@sha256%3A' + 'a'.repeat(64),
  }
}
export const rollback = (job: Deployment): Deployment => ({
  ...job,
  attempt: randomUUID(),
  action: 'rollback',
  artifact: job.fallback,
})

export function object() {
  const { uid, namespace, deployment } = config.image
  return {
    kind: 'Deployment' as const,
    metadata: {
      uid,
      namespace,
      name: deployment,
      generation: 5,
      resourceVersion: '70',
      annotations: { vendor: 'preserve' } as Record<string, string>,
    },
    spec: {
      replicas: 2,
      paused: false,
      template: {
        spec: {
          containers: [
            { name: 'sidecar', image: 'registry.example/other:demo' },
            { name: 'api', image: current },
          ],
        },
      },
    },
    status: {
      replicas: 2,
      updatedReplicas: 2,
      readyReplicas: 2,
      availableReplicas: 2,
      observedGeneration: 5,
      conditions: [] as { type: string; status: string; reason: string }[],
    },
  }
}
export function update(data: ReturnType<typeof object>, attempt: string, image = next) {
  data.metadata.annotations['delivery.vibeone.io/attempt'] = attempt
  data.metadata.generation++
  data.status.observedGeneration++
  data.metadata.resourceVersion = String(Number(data.metadata.resourceVersion) + 1)
  data.spec.template.spec.containers[1]!.image = image
  return data
}
