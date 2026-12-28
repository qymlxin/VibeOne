import type { RuntimeTarget } from '../packages/contracts/runtime.ts'
import { order, config } from './deployer-fixture.ts'
export const priorDigest = 'sha256:' + 'a'.repeat(64),
  nextDigest = 'sha256:' + 'c'.repeat(64)
export const host: RuntimeTarget = {
  kind: 'pm2',
  name: 'orders',
  scope: 'orders',
  package: 'orders',
  profile: 'sha256:' + '7'.repeat(64),
}
export const hostSpec = {
  project: config.project,
  environment: config.environment,
  workspace: config.workspace,
  port: 4351,
  rolloutSeconds: 5,
  runtime: host,
}
export const hostJob = () => ({ ...order(), image: undefined, runtime: host })
