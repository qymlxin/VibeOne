export const checks = [
  'origin',
  'signature',
  'components',
  'instance',
  'identity',
  'intake',
  'drafts',
  'delivery',
  'rehearsal',
  'coding',
  'engineering',
  'operations',
  'incidents',
  'continuity',
  'upgrade',
  'accountability',
] as const
export const decisions = ['pending', 'passed', 'blocked', 'excluded'] as const
export type Check = (typeof checks)[number]
export type Decision = (typeof decisions)[number]
export type Build = {
  format: 'io.vibeone.release.v2' | 'io.vibeone.release.v3'
  version: string
  revision: string
  sourceFiles: number
  image?: { architecture: 'arm64' | 'amd64'; os: 'linux'; id: string; tag: string }
}
export type Outcome = {
  check: Check
  result: Decision
  at: string
  reviewer: string
  evidence: string
  reason?: string
  owner?: string
  due?: string
}
export type RecordBook = {
  format: 'io.vibeone.acceptance.v1'
  release: Build
  fingerprint: string
  environment: string
  entries: Outcome[]
}
export const maximumEntries = 256
export const identifier = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,47}$/
export const digestPattern = /^[0-9a-f]{64}$/
export const bookLimit = 1024 * 1024

export function summary(entries: Outcome[]) {
  const last = new Map(entries.map((e) => [e.check, e]))
  const status = (key: Check) => last.get(key)?.result ?? 'pending'
  const counts = { pending: 0, passed: 0, blocked: 0, excluded: 0 }
  for (const id of checks) counts[status(id)]++
  return { last, status, counts }
}
