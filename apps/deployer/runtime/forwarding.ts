import { hash } from './bundles.ts'
import type { PathPolicy } from '../../../packages/contracts/host.ts'

// Undefined keeps legacy output. Null explicitly removes client headers on a sibling route.
export type Forwarding = { forwardedPrefix?: string | null }
export const prefixHeader = 'X-Forwarded-Prefix'
export function prefixHeaders({ forwardedPrefix }: Forwarding): Array<[string, string]> {
  return forwardedPrefix === undefined
    ? []
    : [
        [prefixHeader, forwardedPrefix ?? ''],
        ['X_Forwarded_Prefix', ''],
        ['X_Forwarded-Prefix', ''],
        ['X-Forwarded_Prefix', ''],
      ]
}

// Two policies can use the same weight artifact. The live response must identify which
// public path mapping is loaded. Exclude private peer addresses and the health endpoint.
export function routeIdentities(paths: PathPolicy[]) {
  const opted = paths.some((p) => p.stripPrefix)
  const mode = opted
    ? 's' + hash(JSON.stringify(paths.map((p) => [p.prefix, !!p.stripPrefix]))).slice(7, 23)
    : ''
  return paths.map(({ prefix, stripPrefix }, i) => ({
    ...(paths.length > 1 || opted ? { marker: 'r' + (i + 1) + mode } : {}),
    ...(opted ? { forwardedPrefix: stripPrefix ? prefix.slice(0, -1) : null } : {}),
  }))
}
export function currentMarker(expected?: string, actual?: string) {
  if (expected) return expected === actual
  // A legacy single path previously allowed application-defined headers.
  return !/^r[1-8]s[0-9a-f]{16}$/.test(actual ?? '')
}
