import type { TrafficPath } from './runtime.ts'
export function selectedPrefixes(paths: ReadonlyArray<{ prefix: string; stripPrefix?: boolean }>) {
  const prefixes = paths.filter((r) => r.stripPrefix).map((r) => r.prefix)
  return prefixes.length ? prefixes : undefined
}
export function sameTraffic(a: TrafficPath, b: TrafficPath) {
  return (
    a.prefix === b.prefix &&
    a.traffic.length === b.traffic.length &&
    a.traffic.every(({ pool, weight }) =>
      b.traffic.some((v) => v.pool === pool && v.weight === weight),
    )
  )
}
export function comparison(previous: TrafficPath[], proposed: TrafficPath[]) {
  return proposed
    .map((row) => {
      const before = previous.find((p) => p.prefix === row.prefix)
      return { row, before, changed: !before || !sameTraffic(before, row) }
    })
    .sort((a, b) => Number(b.changed) - Number(a.changed))
}
