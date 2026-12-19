import type { Actor } from '../../../packages/contracts/model.ts'

// A workspace refresh replaces the member array. Keep labels local to that roster.
const snapshots = new WeakMap<readonly Actor[], ReadonlyMap<string, string>>()

export function ownerLabels(members: readonly Actor[]): ReadonlyMap<string, string> {
  const cached = snapshots.get(members)
  if (cached) return cached
  const groups = new Map<string, Actor[]>()
  const labels = new Map<string, string>()
  for (const entry of members) {
    const key = entry.name.normalize('NFC').trim().replace(/\s+/gu, ' ')
    const group = groups.get(key)
    if (group) group.push(entry)
    else groups.set(key, [entry])
  }
  for (const group of groups.values())
    for (const { id, name } of group)
      labels.set(id, group.length > 1 ? name + '（' + id + '）' : name)
  snapshots.set(members, labels)
  return labels
}
