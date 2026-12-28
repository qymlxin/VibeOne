import type { Actor, Incident, RecordBase } from './model.ts'

export const updateLimit = 32
export const reviewLimit = 8
export const actionLimit = 12
export const historyLimit = 16
export const logKinds = ['impact', 'mitigation', 'verification'] as const
export type LogKind = (typeof logKinds)[number]
type Entry = { actor: Actor; at: string; note: string }
export type Update = Entry & ({ kind: LogKind } | { kind: 'handover'; to: Actor })
export type Change = Entry &
  (
    | { kind: 'assign'; owner: Actor; due: string }
    | { kind: 'report' | 'verify' | 'waive' | 'reopen' }
  )
export type Action = {
  id: string
  title: string
  initial: { owner: Actor; due: string }
  owner: Actor
  due: string
  status: 'open' | 'verified' | 'waived'
  history: Change[]
}
export type Review = {
  revision: number
  actor: Actor
  at: string
  impact: string
  causeStatus: 'confirmed' | 'investigating'
  cause: string
  recovery: string
  added: string[]
  noAction?: string
  reason?: string
}
export interface IncidentBook extends RecordBase {
  updates: Update[]
  actions: Action[]
  reviews: Review[]
}
export type IncidentProgress = {
  revision: number
  pending: number
  owners: string[]
  actions: number
  due?: string
}
export type IncidentSnapshot = {
  incident: Incident
  updates: Update[]
  actions: Action[]
  reviews: Review[]
}
export function actionText(actions: Action[]) {
  return [
    '事件整改跟进',
    ...actions
      .filter((a) => a.status === 'open')
      .map((a) => a.id + ' · ' + a.title + '（截止 ' + a.due + ' UTC）'),
  ].join('\n')
}
export function incidentSummary(i: IncidentSnapshot['incident']) {
  const elapsed = (at?: string) =>
    at ? Math.max(0, Math.floor((Date.parse(at) - Date.parse(i.createdAt)) / 1000)) : undefined
  return {
    origin: i.origin,
    severity: i.severity,
    status: i.status,
    updateCount: i.logCount ?? 0,
    acknowledgedAfterSeconds: elapsed(i.acknowledgedAt),
    resolvedAfterSeconds: elapsed(i.resolvedAt),
  }
}

export type IncidentAnalysis = {
  id: string
  version: number
  summary: ReturnType<typeof incidentSummary>
}
