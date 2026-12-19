import type { Actor, RecordBase, Requirement, Stage } from './model.ts'

export const maxDependencyLinks = 16
export const maxDependencyGroup = 256
export const dependencyPageSize = 12
export const dependencyReasonLimit = 240

// An existing deployment must remain operable even after returning to development.
export function canEditDependencies(item: Pick<Requirement, 'status' | 'stage' | 'releases'>) {
  return (
    item.status !== 'withdrawn' &&
    item.stage !== 'done' &&
    item.stage !== 'observation' &&
    item.releases.every((plan) => plan.state === 'rejected' && plan.attempts.length === 0)
  )
}

type Decision = {
  actor: Actor
  reason: string
  downstreamVersion: number
  upstreamVersion: number
}
export type Dependency = RecordBase &
  Decision & {
    requirement: string
    upstream: string
    status: 'linked' | 'removed'
    removed?: Decision & { at: string }
  }
export type DependencyPeer = {
  id: string
  version: number
  title: string
  ownerName: string
  stage: Stage
  status?: 'withdrawn'
}
export type DependencyLink = Pick<Dependency, 'id' | 'version' | 'createdAt'> &
  Decision & { peer: DependencyPeer }
export type DependencyHistory = DependencyLink &
  Pick<Dependency, 'removed'> & { direction: 'waiting' | 'blocking' }
export type DependencyGroup = {
  revision: number
  waiting: DependencyLink[]
  blocking: DependencyLink[]
  history: number
}
export type DependencyCounts = { waiting: number; blocking: number }
