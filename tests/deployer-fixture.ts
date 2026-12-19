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
