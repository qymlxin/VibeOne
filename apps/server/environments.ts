import { observedChecks, type Release } from '../../packages/contracts/model.ts'
import { requireThat } from './errors.ts'
import type { Store } from './store.ts'

// Ownership is the committed release state. There is no independent lease to expire or reset.
export function holder(store: Store, project: string, environment: string, except = '') {
  const row = store.db
    .prepare(
      `SELECT id, json_extract(body,'$.releases[#-1]') AS plan FROM records
 WHERE project=? AND kind='requirement' AND status IN ('release','observation') AND id<>?
 AND json_extract(body,'$.releases[#-1].environment')=?
 AND json_extract(body,'$.releases[#-1].state') NOT IN ('requested','rejected','rolledBack','closed','promoted')
 ORDER BY updated ASC, rowid ASC LIMIT 1`,
    )
    .get(project, except, environment)
  if (!row) return
  return { requirement: String(row.id), plan: JSON.parse(String(row.plan)) as Release }
}

export function exclusive(store: Store, project: string, environment: string, requirement: string) {
  const other = holder(store, project, environment, requirement)
  requireThat(
    !other,
    '环境正由 ' + other?.requirement + ' 占用，释放后请重新核对',
    409,
    'environment_busy',
  )
}

export function observing(store: Store, project: string, environment: string, resource: string) {
  const owning = holder(store, project, environment)
  if (
    !owning ||
    owning.plan.state !== 'observing' ||
    !observedChecks(owning.plan).includes(resource)
  )
    return
  const latest = owning.plan.attempts.at(-1)
  if (latest?.action !== 'deploy' || latest.state !== 'succeeded') return
  return {
    link: { requirement: owning.requirement, attempt: latest.id },
    artifact: owning.plan.artifact,
  }
}
