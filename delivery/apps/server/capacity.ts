import type { Capacity } from '../../packages/contracts/capacity.ts'
import { policyBlock } from '../../packages/contracts/capacity.ts'
import { canEditCode, type Engine, type Run } from '../../packages/contracts/model.ts'
import type { Project } from './config.ts'
import type { Store } from './store.ts'
import { requireThat } from './errors.ts'

export const allowedEngine = (project: Project, engine: Engine) =>
  project.runnerPolicy?.engines.includes(engine) ?? true

// Count durable role leases, including interrupted attempts, over UTC calendar periods.
export function capacity(store: Store, project: Project, at = store.now()): Capacity | undefined {
  const policy = project.runnerPolicy
  if (!policy) return
  const day = at.slice(0, 10)
  const start = day + 'T00:00:00.000Z'
  const tomorrow = new Date(Date.parse(start) + 86_400_000).toISOString()
  const monthly = policy.monthlyStarts !== undefined
  const first = day.slice(0, 7) + '-01T00:00:00.000Z'
  const next = new Date(first)
  next.setUTCMonth(next.getUTCMonth() + 1)
  const used = store.db
    .prepare(
      `SELECT count(*) AS total,
 count(*) FILTER (WHERE json_extract(body,'$.startedAt')>=? AND json_extract(body,'$.startedAt')<?) AS n FROM records
 WHERE project=? AND kind='run' AND json_extract(body,'$.startedAt')>=? AND json_extract(body,'$.startedAt')<?`,
    )
    .get(
      start,
      tomorrow,
      project.id,
      monthly ? first : start,
      monthly ? next.toISOString() : tomorrow,
    )
  // One active record represents the current role plus the unstarted suffix of a sequence.
  const reserved = store.db
    .prepare(
      `SELECT sum(
   CASE WHEN status='queued' THEN 1 ELSE 0 END
   + coalesce(json_array_length(body,'$.sequence.roles')-json_array_length(body,'$.sequence.previous')-1,0)
 ) AS n FROM records WHERE project=? AND kind='run' AND status IN ('queued','running')`,
    )
    .get(project.id)
  return {
    ...policy,
    day,
    ...(monthly ? { monthStarted: Number(used!.total) } : {}),
    started: Number(used!.n),
    reserved: Number(reserved!.n ?? 0),
  }
}

export function admit(
  store: Store,
  project: Project,
  request: Pick<Run, 'engine' | 'role' | 'sequence'>,
  claimAt?: string,
) {
  if (!project.runnerPolicy) return
  requireThat(allowedEngine(project, request.engine), '项目未开放所选引擎', 403, 'runner_policy')
  const data = capacity(store, project, claimAt)!
  // At claim the run is already reserved. Process in queue order if a limit was lowered.
  if (claimAt) data.reserved = 0
  const { sequence, role } = request
  const remainingRoles = sequence ? sequence.roles.slice(sequence.previous.length) : [role]
  const editing = remainingRoles.some(canEditCode)
  const reason = policyBlock(data, remainingRoles.length, editing)
  requireThat(!reason, reason, data.readOnly && editing ? 403 : 429, 'runner_policy')
}
