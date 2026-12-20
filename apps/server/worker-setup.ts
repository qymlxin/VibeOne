import { workerAccess, workerReport } from '../../packages/contracts/worker-setup.ts'
import { engines } from '../../packages/contracts/model.ts'
import { usageDates } from '../../packages/contracts/usage.ts'
import type { Context } from './context.ts'
import type { Runs } from './runs.ts'
import { authorize, type Project } from './config.ts'
import { allowedEngine } from './capacity.ts'

// This endpoint must not register a worker, sweep stale leases or read the queue.
export function workerPolicy(project: Project, origin: string) {
  return workerAccess.parse({
    format: 'io.vibeone.worker-access.v1',
    project: project.id,
    origin,
    engines: engines.filter((engine) => allowedEngine(project, engine)),
    readOnly: project.runnerPolicy?.readOnly ?? false,
  })
}
export function workerSetup(
  { project, store, member }: Context,
  runs: Runs,
  origin: string,
  demo: boolean,
) {
  authorize(member, 'admin')
  const captured = store.now()
  const from = usageDates(captured, 30)[0] + 'T00:00:00.000Z'
  const live = runs.available(project.id)
  // Work back through successful completions in by_state order. Never return an instruction,
  // summary, patch, key name, lease, worker instance or host path to the browser.
  const receipt = store.db
    .prepare(`SELECT requirement, json_extract(body,'$.role') AS role, json_extract(body,'$.finishedAt') AS at
   FROM records
   WHERE project=? AND kind='run' AND status='succeeded' AND updated BETWEEN ? AND ?
     AND json_extract(body,'$.engine')=?
     AND json_extract(body,'$.startedAt') BETWEEN ? AND ?
     AND json_extract(body,'$.finishedAt') BETWEEN json_extract(body,'$.startedAt') AND ?
     AND json_type(body,'$.result.usage.input')='integer'
     AND json_type(body,'$.result.usage.output')='integer'
   ORDER BY updated DESC,rowid DESC LIMIT 1`)
  const configured = !!project.runnerKey
  return workerReport.parse({
    project: project.id,
    origin,
    demo,
    captured,
    configured,
    readOnly: project.runnerPolicy?.readOnly ?? false,
    engines: engines.map((engine) => {
      const allowed = allowedEngine(project, engine)
      const success = receipt.get(project.id, from, captured, engine, from, captured, captured)
      return {
        engine,
        allowed,
        online: configured && allowed && live.includes(engine),
        ...(success && String(success.requirement).startsWith(project.id + '-') ? { success } : {}),
      }
    }),
  })
}
