import type { Actor } from '../../../packages/contracts/model.ts'

// A workspace refresh replaces the member array. Keep labels local to that roster.
const snapshots = new WeakMap<readonly Actor[], ReadonlyMap<string, string>>()

export function ownerLabels(members: readonly Actor[]): ReadonlyMap<string, string> {
  const cached = snapshots.get(members)
  if (cached) return cached
  const canonical = (name: string) => name.normalize('NFC').trim().replace(/\s+/gu, ' ')
  const groups = new Map<string, Actor[]>()
  const shared = new Set<Actor[]>()
  const labels = new Map<string, string>()
  for (const entry of members) {
    labels.set(entry.id, entry.name)
    const key = canonical(entry.name)
    const group = groups.get(key)
    if (group) {
      group.push(entry)
      shared.add(group)
    } else groups.set(key, [entry])
  }
  // A literal name may match a generated label. Visit each affected group once.
  for (const group of shared) {
    for (const { id, name } of group) {
      const label = name + '（' + id + '）'
      labels.set(id, label)
      const literal = groups.get(canonical(label))
      if (literal) shared.add(literal)
    }
  }
  snapshots.set(members, labels)
  return labels
}
