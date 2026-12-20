import type { Store } from './store.ts'
import type { Incident } from '../../packages/contracts/model.ts'

// Match the queue's published-review and corrective predicates. Exclude completed history.
const outstanding = `kind='incident' AND (
  status IN ('open','acknowledged') OR
  (status='resolved' AND (json_extract(body,'$.review.revision') IS NULL
                          OR json_extract(body,'$.review.pending')>0))
)`

export const responseIndex = `
  CREATE INDEX IF NOT EXISTS incident_response_work ON records (
    project, json_extract(body,'$.severity'), status, json_extract(body,'$.review.due'),
    json_extract(body,'$.review.pending'), json_extract(body,'$.createdAt'),
    json_type(body,'$.coordinator'), json_extract(body,'$.review.revision'), id
  ) WHERE ${outstanding};
`

// One incident may have many actions with different deadlines. Count incidents before
// expanding any action lists. Fetch a book only if its earliest open deadline has passed.
export const responseQuery = `
  WITH work AS NOT MATERIALIZED (
    SELECT id,status,json_extract(body,'$.severity') AS severity,
      json_extract(body,'$.createdAt') AS created,
      json_type(body,'$.coordinator') AS coordinator,
      json_extract(body,'$.review.revision') AS review,
      json_extract(body,'$.review.pending') AS pending,
      json_extract(body,'$.review.due') AS due
    FROM records INDEXED BY incident_response_work
    WHERE project=:project AND ${outstanding}
  ), summary AS (
    SELECT severity,
      count(*) FILTER (WHERE status IN ('open','acknowledged')) AS unresolved,
      count(*) FILTER (WHERE status='open') AS waiting,
      min(created) FILTER (WHERE status='open') AS waitingSince,
      min(created) FILTER (WHERE status IN ('open','acknowledged')) AS unresolvedSince,
      count(*) FILTER (WHERE status='acknowledged' AND coordinator='object') AS handedOver,
      count(*) FILTER (WHERE status='resolved' AND review IS NULL) AS awaitingReview,
      coalesce(sum(pending),0) AS corrective,
      coalesce(sum(pending) FILTER (WHERE due<:today),0) AS toCheck
    FROM work GROUP BY severity
  ), deadlines AS (
    SELECT w.severity,count(*) AS checked,
      count(*) FILTER (WHERE json_extract(a.value,'$.due')<:today) AS overdue
    FROM work w
    CROSS JOIN records b
    CROSS JOIN json_each(b.body,'$.actions') a
    WHERE w.severity IN ('critical','warning','info') AND w.status='resolved'
      AND w.due<:today AND w.pending>0
      AND b.project=:project AND b.kind='incidentBook' AND b.id=w.id
      AND json_extract(a.value,'$.status')='open'
    GROUP BY w.severity
  )
  SELECT summary.*,coalesce(checked,0) AS checked,coalesce(overdue,0) AS overdue
  FROM summary LEFT JOIN deadlines USING (severity)`

export const incidentSeverities = [
  'critical',
  'warning',
  'info',
] as const satisfies readonly Incident['severity'][]

function age(now: number, since: unknown, count: number) {
  if (!count) return 0
  const start = typeof since === 'string' ? Date.parse(since) : NaN
  if (!Number.isFinite(start)) throw Error('Invalid incident registration time')
  return Math.max(0, Math.floor((now - start) / 1000))
}

export function responseMetrics(store: Store, project: string) {
  const now = new Date(store.now())
  const rows = store.db
    .prepare(responseQuery)
    .all({ project, today: now.toISOString().slice(0, 10) })
  // Never pass a database value to the exposition as a label or free-form sample.
  if (
    rows.some(
      (row) => !incidentSeverities.some((s) => s === row.severity) || row.toCheck !== row.checked,
    )
  )
    throw Error('Inconsistent incident response summary')
  return incidentSeverities.map((severity) => {
    const row = rows.find((r) => r.severity === severity)
    const waiting = Number(row?.waiting ?? 0)
    const unresolved = Number(row?.unresolved ?? 0)
    const corrective = Number(row?.corrective ?? 0)
    if (!Number.isSafeInteger(corrective) || corrective < 0)
      throw Error('Invalid corrective action count')
    return {
      severity,
      unresolved,
      waiting,
      waitingSeconds: age(now.getTime(), row?.waitingSince, waiting),
      unresolvedSeconds: age(now.getTime(), row?.unresolvedSince, unresolved),
      handedOver: Number(row?.handedOver ?? 0),
      awaitingReview: Number(row?.awaitingReview ?? 0),
      corrective,
      overdue: Number(row?.overdue ?? 0),
    }
  })
}
