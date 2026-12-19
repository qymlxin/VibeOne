import { resolve, join } from 'node:path'
import { hostIdentity, hostConfig } from '../../../packages/contracts/host.ts'
import { read, credentials } from '../settings.ts'
import { hash } from './bundles.ts'
export {
  hostConfig,
  profileConfig,
  type Profile,
  type GateProfile,
  type ProcessProfile,
  type ImageProfile,
  type SingleProfile,
} from '../../../packages/contracts/host.ts'

export function resolveHost(input: unknown) {
  const id = hostIdentity(hostConfig.parse(input))
  return id.bind(hash(id.source))
}
export type HostDestination = ReturnType<typeof resolveHost>['spec']
export function hostSettings(dir: string) {
  const root = resolve(dir)
  const host = resolveHost(JSON.parse(read(join(root, 'config.json'), 32768)))
  const secrets = credentials(root, 'RUNTIME_READ')
  secrets()
  return { ...host, secrets, root }
}
