export const processKinds = ['pm2', 'systemd', 'supervisor'] as const
export const gatewayKinds = ['nginx', 'traefik', 'caddy', 'haproxy'] as const
export const isGateway = (kind: string): kind is (typeof gatewayKinds)[number] =>
  gatewayKinds.some((k) => k === kind)
export const isProcess = (kind: string): kind is (typeof processKinds)[number] =>
  processKinds.some((k) => k === kind)
export const runtimeKinds = [
  'docker',
  'compose',
  'podman',
  'swarm',
  ...processKinds,
  ...gatewayKinds,
] as const
export interface RuntimeTarget {
  kind: (typeof runtimeKinds)[number]
  name: string
  scope: string
  package: string
  profile: string
}
const fields = ['kind', 'name', 'scope', 'package', 'profile'] as const
export function matchesRuntime(actual: unknown, expected?: RuntimeTarget) {
  if (expected === undefined) return actual === undefined
  return (
    !!actual &&
    typeof actual === 'object' &&
    !Array.isArray(actual) &&
    Object.keys(actual).length === fields.length &&
    fields.every(
      (key) =>
        typeof expected[key] === 'string' &&
        !!expected[key] &&
        Object.hasOwn(actual, key) &&
        (actual as Record<string, unknown>)[key] === expected[key],
    )
  )
}
