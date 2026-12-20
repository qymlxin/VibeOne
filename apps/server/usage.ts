import { usageDates, type UsageWindow } from '../../packages/contracts/usage.ts'
import { usageReport, usageQuery } from '../../packages/contracts/usage-schema.ts'
import { authorize } from './config.ts'
import type { Context } from './context.ts'
export function usage({ member, store, project }: Context, query: unknown, demo: boolean) {
  authorize(member, 'admin')
  const days = Number(usageQuery.parse(query).days) as UsageWindow
  const captured = store.now()
  const from = usageDates(captured, days)[0] + 'T00:00:00.000Z'
  // Keep the lease timestamp predicate identical to the partial runner_starts index.
  // A missing SDK result must not become a reported pair of zeros.
  const rows = store.db
    .prepare(
      `WITH leases AS (
 SELECT substr(json_extract(body,'$.startedAt'),1,10) AS day,
 json_extract(body,'$.engine') AS engine,json_extract(body,'$.role') AS role,
 json_extract(body,'$.result.usage.input') AS i, json_extract(body,'$.result.usage.output') AS o
 FROM records WHERE project=? AND kind='run'
 AND json_extract(body,'$.startedAt')>=? AND json_extract(body,'$.startedAt')<=?
 )
 SELECT day,engine,role,count(*) AS started,
 count(*) FILTER(WHERE i IS NOT NULL AND o IS NOT NULL) AS reported,
 sum(i) FILTER(WHERE o IS NOT NULL) AS input, sum(o) FILTER(WHERE i IS NOT NULL) AS output
 FROM leases GROUP BY day,engine,role ORDER BY day,engine,role`,
    )
    .all(project.id, from, captured)
  return usageReport.parse({ format: 1, project: project.id, captured, demo, days, rows })
}
