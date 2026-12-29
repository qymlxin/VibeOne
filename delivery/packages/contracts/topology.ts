import { windowIsCurrent } from './prometheus.ts'
import { jobIsCurrent } from './kube-objects.ts'
import { wholeDaysLeft } from './domain-health.ts'
import type { Resource, Environment, Probe } from './model.ts'
import type { MonitorViewData } from './monitor.ts'
export type ManualState = Probe['status'] | 'unchecked' | 'stale'
export interface Asset extends Resource {
  dependsOn?: string[]
  manual?: ManualState
  latest?: Probe
  monitor?: MonitorViewData
}
export function manualState(
  last: Pick<Probe, 'status' | 'startedAt' | 'domain' | 'kubeObject' | 'prometheus'> | undefined,
  now: number,
): ManualState {
  if (!last) return 'unchecked'
  const age = now - Date.parse(last.startedAt)
  if (!Number.isFinite(age) || age < 0 || age > 600_000) return 'stale'
  if (
    last.domain?.type === 'tls' &&
    !(wholeDaysLeft(Date.parse(last.domain.expiresAt), now) >= last.domain.minDays)
  )
    return 'stale'
  if (last.prometheus && !windowIsCurrent(last.prometheus, now)) return 'stale'
  if (last.kubeObject?.kind === 'Job' && !jobIsCurrent(last.kubeObject, now)) return 'stale'
  return last.status
}
export function impact(resources: Asset[], environments: Environment[], id: string) {
  const index = new Map(resources.map((r) => [r.id, r]))
  const selected = index.get(id)
  if (!selected) return
  const consumers = new Map<string, Asset[]>()
  for (const row of resources)
    for (const dep of row.dependsOn ?? []) {
      const peers = consumers.get(dep) ?? []
      peers.push(row)
      consumers.set(dep, peers)
    }
  const adjacent = (id: string) => consumers.get(id) ?? []
  const queue = [selected]
  const distance = new Map<string, number>([[id, 0]])
  const links = new Map<string, string>()
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i]!.id
    for (const other of adjacent(current)) {
      if (distance.has(other.id)) continue
      distance.set(other.id, distance.get(current)! + 1)
      links.set(other.id, current)
      queue.push(other)
    }
  }
  const environmentsAtRisk = environments.flatMap((env) => {
    let first: string | undefined
    for (const key of env.checks) {
      if (distance.has(key) && (!first || distance.get(key)! < distance.get(first)!)) first = key
    }
    return first ? [{ env, first }] : []
  })
  function path(start: string) {
    if (!distance.has(start)) return []
    const nodes: Asset[] = []
    let next: string | undefined = start
    while (next) {
      nodes.push(index.get(next)!)
      next = links.get(next)
    }
    return nodes
  }
  return {
    selected,
    inputs: (selected.dependsOn ?? []).flatMap((key) => index.get(key) ?? []),
    direct: adjacent(id),
    all: queue.slice(1),
    environments: environmentsAtRisk,
    distance,
    path,
  }
}
