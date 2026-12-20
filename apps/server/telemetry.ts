import type { Requirement, RuntimeSummary, Release } from '../../packages/contracts/model.ts'
import { allowed, observedChecks } from '../../packages/contracts/model.ts'
import { digest } from './config.ts'
import type { Context } from './context.ts'
import { manualState } from '../../packages/contracts/topology.ts'
import { resourceRevision } from './probes.ts'

// Deliberate allowlists. Do not serialize the release aggregate or upstream probe responses.
export function releaseSummary(release?: Release) {
  if (!release) return
  const { environment, state, production, artifact, fallback, strategy } = release
  return { environment, state, production, artifact, fallback, strategy }
}
export function previewRuntime({ member, project, store }: Context, item: Requirement) {
  if (!allowed(member, 'operator') || !['release', 'observation'].includes(item.stage)) return
  const release = item.releases.at(-1)
  if (!release || ['rolledBack', 'rejected', 'promoted'].includes(release.state)) return
  const p = project.id,
    latest = release.attempts.at(-1),
    now = Date.parse(store.now())
  const rows = store.db
    .prepare(
      `SELECT json_extract(body,'$.severity') AS level,COUNT(*) n FROM records
 WHERE project=? AND kind='incident' AND status IN ('open','acknowledged')
 AND (requirement=? OR json_extract(body,'$.environment')=? OR resource IN (SELECT value FROM json_each(?))) GROUP BY level`,
    )
    .all(p, item.id, release.environment, JSON.stringify(observedChecks(release)))
  const count = (severity: string) => Number(rows.find((row) => row.level === severity)?.n ?? 0)
  const summary: RuntimeSummary = {
    environment: release.environment,
    unresolved: { critical: count('critical'), warning: count('warning'), info: count('info') },
    checks: observedChecks(release).map((resource) => {
      const config = project.resources.find(
        (r) => r.id === resource && r.environment === release.environment,
      )
      const sample = store.list(p, 'probe', { resource, limit: 1 })[0]
      if (!config || !sample || resourceRevision(config) !== sample.resourceRevision)
        return { resource, status: 'unchecked' }
      return {
        resource,
        status: sample.status,
        measurement: sample.summary,
        startedAt: sample.startedAt,
        currentDeployment:
          !!latest &&
          latest.action === 'deploy' &&
          latest.state === 'succeeded' &&
          sample.attempt === latest.id &&
          sample.requirement === item.id,
        stale: manualState(sample, now) === 'stale',
      }
    }),
  }
  return { digest: digest(JSON.stringify([p, item.id, item.version, summary])), summary }
}
