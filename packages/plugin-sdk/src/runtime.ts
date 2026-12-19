export const runtimeKinds = [
  'docker',
  'compose',
  'podman',
  'swarm',
  'pm2',
  'systemd',
  'nginx',
  'traefik',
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
