import type { Profile, HostDestination } from './profile.ts'
import { processDriver } from './process.ts'
import { gatewayDriver, renderRoute } from './gateway.ts'
import { containerDriver, composeOverride, createArguments } from './containers.ts'
import type { Driver } from './platform.ts'

export function runtimeDriver(profile: Profile, spec: HostDestination): Driver {
  if (profile.kind === 'pm2' || profile.kind === 'systemd') return processDriver(profile)
  if (profile.kind === 'nginx' || profile.kind === 'traefik') return gatewayDriver(profile)
  return containerDriver(profile, spec.runtime.profile, spec.rolloutSeconds)
}
export async function render(profile: Profile, spec: HostDestination, digest: string) {
  switch (profile.kind) {
    case 'nginx':
    case 'traefik':
      return renderRoute(profile, digest)
    case 'compose':
      return composeOverride(profile, digest)
    case 'docker':
    case 'podman':
      return (
        JSON.stringify([profile.kind, ...createArguments(profile, spec.runtime.profile, digest)]) +
        '\n'
      )
    default:
      throw Error('No generated file for this target')
  }
}
