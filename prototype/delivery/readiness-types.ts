export const checkIds = [
  'https',
  'people',
  'separation',
  'identity',
  'examples',
  'sources',
  'chat',
  'drafts',
  'runners',
  'completed',
  'prototype',
  'builds',
  'production',
  'deployment',
  'probes',
  'schedules',
  'incidents',
  'extensions',
] as const
export const readinessStates = ['blocked', 'pending', 'verified', 'unused'] as const
export type CheckId = (typeof checkIds)[number]
export type CheckState = (typeof readinessStates)[number]
export interface CheckResult {
  id: CheckId
  status: CheckState
  count: number
  total: number
}
export interface ReadinessReport {
  format: 1
  project: string
  captured: string
  demo: boolean
  checks: CheckResult[]
}
