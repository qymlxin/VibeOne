import { artifactDigest, validDigest } from '../../../packages/contracts/images.ts'
import { hostIdentity } from '../../../packages/contracts/host.ts'
import { matchesRuntime } from '../../../packages/plugin-sdk/src/runtime.ts'
import { Conflict, type HostChange, type Journal } from '../journal.ts'
import { hash } from './bundles.ts'
import { containerSlots } from './containers.ts'
import { invoke, type Invoke } from './platform.ts'
import type { HostDestination, SingleProfile } from './profile.ts'

type Slot = Awaited<ReturnType<ReturnType<typeof containerSlots>['locate']>> | null

function describe(row: Slot, host: HostChange) {
  if (row === null) return { role: 'unverified' } as const
  if (!row) return null
  const identity = hash(row.id)
  const intent = host.container
  const role =
    identity === host.identity && row.digest === host.previous
      ? 'original'
      : intent &&
          intent.phase !== 'preparing' &&
          identity === intent.identity &&
          row.digest === host.next
        ? 'candidate'
        : 'other'
  return {
    role,
    identity,
    digest: row.digest,
    status: row.status,
    startedAt: row.startedAt,
  } as const
}
type Evidence = Record<'official' | 'standby' | 'stage', ReturnType<typeof describe>>
type Step =
  'return-candidate-to-stage' | 'return-original-name' | 'start-original' | 'park-candidate'
type Decision =
  | { action: 'restore'; steps: Step[] }
  | { action: 'manual-review' | 'observe' | 'check-original'; reason: string }

function decide(operation: string, intent: HostChange['container'], slots: Evidence): Decision {
  const { official, standby, stage } = slots
  const blocked = (reason: string): Decision => ({ action: 'manual-review', reason })
  if (Object.values(slots).some((row) => row?.role === 'unverified'))
    return blocked('Cannot verify all three slots, ownership, mounts and engine states.')
  if (!intent)
    return blocked(
      'Legacy attempt lacks durable candidate identity. Review the original journal and engine.',
    )
  if (intent.phase === 'starting') {
    if (official?.role === 'candidate' && official.status !== 'created')
      return {
        action: 'observe',
        reason: 'Start was requested. Use recover to observe the activated candidate.',
      }
    return blocked('Start may have been requested. Check the engine before intervention.')
  }
  if (operation !== 'deploy') return blocked('An interrupted rollback needs independent review.')
  if (intent.phase !== 'staged')
    return blocked(
      'No durable staging checkpoint. Review the original and any incomplete creation.',
    )
  const staged = stage?.role === 'candidate' && stage.status === 'created'
  const stopped =
    standby?.role === 'original' && (standby.status === 'exited' || standby.status === 'stopped')
  if (official?.role === 'original') {
    if (
      official.status === 'running' &&
      !stage &&
      standby?.role === 'candidate' &&
      standby.status === 'created'
    )
      return {
        action: 'check-original',
        reason:
          'Verify original readiness and no pending changes before confirming a failed deployment.',
      }
    if (!standby && staged) {
      if (official.status === 'running') return { action: 'restore', steps: ['park-candidate'] }
      if (official.status === 'exited' || official.status === 'stopped')
        return { action: 'restore', steps: ['start-original', 'park-candidate'] }
    }
  }
  if (stopped && !official && staged)
    return {
      action: 'restore',
      steps: ['return-original-name', 'start-original', 'park-candidate'],
    }
  if (stopped && !stage && official?.role === 'candidate' && official.status === 'created')
    return {
      action: 'restore',
      steps: [
        'return-candidate-to-stage',
        'return-original-name',
        'start-original',
        'park-candidate',
      ],
    }
  return blocked(
    'Unexpected slot, identity, version or start state. Preserve all containers for review.',
  )
}

export function containerRecovery({
  journal,
  profile,
  spec,
  attempt,
  run = invoke,
}: {
  journal: Journal
  profile: SingleProfile
  spec: HostDestination
  attempt: string
  run?: Invoke
}) {
  if (profile.kind !== 'docker' && profile.kind !== 'podman')
    throw new Conflict('Expected a standalone container')
  const { runtime, ...service } = spec
  const binding = hostIdentity({ ...service, package: runtime.package, profile })
  if (!matchesRuntime(runtime, binding.bind(hash(binding.source)).spec.runtime))
    throw new Conflict('Container profile changed')
  const { stage, standby, locate } = containerSlots(profile, runtime.profile, run)
  const read = (name: string) => locate(name).catch(() => null)
  async function review() {
    const entry = journal.active()
    const host = entry?.host
    if (
      !host ||
      !entry ||
      entry.job.attempt !== attempt ||
      (entry.state !== 'applying' && entry.state !== 'uncertain') ||
      entry.job.project !== spec.project ||
      entry.job.environment !== spec.environment ||
      !matchesRuntime(entry.job.runtime, runtime) ||
      !validDigest(host.identity) ||
      host.next !== artifactDigest(entry.job.artifact, runtime.package) ||
      (entry.job.action === 'deploy' &&
        host.previous !== artifactDigest(entry.job.fallback, runtime.package))
    )
      throw new Conflict('No matching interrupted container change')
    const [officialRow, standbyRow, stageRow] = await Promise.all([
      read(profile.name),
      read(standby),
      read(stage),
    ])
    const slots = {
      official: describe(officialRow, host),
      standby: describe(standbyRow, host),
      stage: describe(stageRow, host),
    }
    if (JSON.stringify(journal.active()) !== JSON.stringify(entry))
      throw new Conflict('Attempt changed')
    const decision = decide(entry.job.action, host.container, slots)
    const evidence = {
      schema: 'io.vibeone.container-reconciliation.v1',
      project: spec.project,
      environment: spec.environment,
      runtime,
      release: entry.job.release,
      requirement: entry.job.requirement,
      attempt,
      operation: entry.job.action,
      state: entry.state,
      checkpoint: host.container?.phase ?? 'legacy',
      journal: hash(JSON.stringify(entry)),
      slots,
      decision,
    }
    const report =
      decision.action === 'restore'
        ? { ...evidence, approval: hash(JSON.stringify(evidence)) }
        : evidence
    return { entry, report }
  }
  return { preview: async () => (await review()).report }
}
