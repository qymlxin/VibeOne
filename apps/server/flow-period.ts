import type { DatabaseSync } from 'node:sqlite'
import {
  pageSize,
  type FlowDispatch,
  type FlowInterval,
  type FlowRow,
  type FlowScope,
} from '../../packages/contracts/flow.ts'

// These fixed SQL fragments never contain client input. SQLite aggregates the whole period,
// projecting at most one requested evidence page into JS.
const page = (projection: string, sort: string) => `
  CASE WHEN scope=:scope THEN (
    SELECT json_group_array(${projection})
    FROM (SELECT * FROM observations WHERE scope=:scope ORDER BY ${sort} LIMIT ${pageSize} OFFSET :offset)
  ) END AS evidence`

// Count each endpoint once per subject. A resolution-only upstream alert has no known start.
// Events from before the selected period may still start an overlapping duration.
export const periodIntervals = `
WITH endpoints AS (
  SELECT subject AS id,seq,at,
    CASE WHEN type IN ('requirement.create','release.close') THEN 'delivery' ELSE 'recovery' END AS scope,
    type IN ('requirement.create','incident.report','incident.firing') AS begins
  FROM audit INDEXED BY audit_project
  WHERE project=:project AND at<=:captured AND (
    (type IN ('requirement.create','release.close') AND subject=requirement)
    OR type IN ('incident.report','incident.firing','incident.resolve','incident.resolved')
  )
), pairs AS (
  SELECT scope,id,
    min(at) FILTER (WHERE begins) AS start,
    max(at) FILTER (WHERE NOT begins) AS finish,
    count(*)=2 AND sum(begins)=1 AND
      min(seq) FILTER (WHERE begins)<max(seq) FILTER (WHERE NOT begins) AS paired
  FROM endpoints GROUP BY scope,id HAVING finish>=:from
), observations AS MATERIALIZED (
  SELECT scope,id,start,finish AS at,
    CASE WHEN paired AND start<=finish
      THEN CAST(round((julianday(finish)-julianday(start))*86400000) AS INTEGER)
    END AS elapsed
  FROM pairs
), ranked AS (
  SELECT scope,elapsed,count(elapsed) OVER (PARTITION BY scope) AS samples,
    row_number() OVER (PARTITION BY scope ORDER BY elapsed NULLS LAST) AS position
  FROM observations
)
SELECT scope,count(*) AS total,count(*)-count(elapsed) AS missing,
  avg(elapsed) FILTER (WHERE position IN ((samples+1)/2,(samples+2)/2)) AS medianMs,
  max(elapsed) FILTER (WHERE position=(9*samples+9)/10) AS p90Ms,
  ${page(
    `CASE WHEN elapsed IS NULL THEN json_object('id',id,'at',at,'state','missing')
    ELSE json_object('id',id,'at',at,'start',start,'elapsedMs',elapsed,
    'state',CASE WHEN scope='delivery' THEN 'delivered' ELSE 'resolved' END) END`,
    'at DESC,id',
  )}
FROM ranked GROUP BY scope`

// queue_released bounds JSON traversal to requirements in this project whose release
// history may have changed since the first UTC date. Keep each attempt's original target.
export const periodDispatches = `
WITH attempts AS (
  SELECT q.id,
    json_extract(a.value,'$.id') AS attempt,
    json_extract(a.value,'$.action') AS scope,
    json_extract(a.value,'$.at') AS requested,
    json_extract(a.value,'$.state') AS outcome,
    json_extract(a.value,'$.receivedAt') AS received
  FROM requirement_queue AS q INDEXED BY queue_released
  CROSS JOIN records AS r
  CROSS JOIN json_each(r.body,'$.releases') AS rel
  CROSS JOIN json_each(rel.value,'$.attempts') AS a
  WHERE q.project=:project AND q.released=1 AND q.updated>=:from
    AND r.project=q.project AND r.kind='requirement' AND r.id=q.id
    AND json_extract(rel.value,'$.production')=1
    AND (json_extract(a.value,'$.state') IS NOT 'cancelled' OR json_extract(a.value,'$.dispatchedAt') IS NOT NULL)
), classified AS (
  SELECT *, outcome IN ('succeeded','failed') AND julianday(received)>=julianday(requested) AS confirmed
  FROM attempts WHERE scope IN ('deploy','rollback')
), receipts AS (
  SELECT id,scope,attempt,
    CASE WHEN confirmed THEN received ELSE requested END AS at,
    CASE WHEN confirmed THEN outcome ELSE 'unconfirmed' END AS state
  FROM classified
), observations AS MATERIALIZED (
  SELECT * FROM receipts WHERE at BETWEEN :from AND :captured
)
SELECT scope,
  sum(state='succeeded') AS succeeded,sum(state='failed') AS failed,sum(state='unconfirmed') AS unconfirmed,
  ${page("json_object('id',id,'at',at,'attempt',attempt,'state',state)", 'at DESC,id,attempt')}
FROM observations GROUP BY scope`

export function periodFacts(
  db: DatabaseSync,
  params: {
    project: string
    from: string
    captured: string
    scope: FlowScope
    offset: number
  },
) {
  const emptyInterval = (): FlowInterval => ({ total: 0, missing: 0, medianMs: null, p90Ms: null })
  const emptyAttempts = (): FlowDispatch => ({ succeeded: 0, failed: 0, unconfirmed: 0 })
  const result = {
    delivery: emptyInterval(),
    recovery: emptyInterval(),
    deploy: emptyAttempts(),
    rollback: emptyAttempts(),
    items: [] as FlowRow[],
  }
  for (const { scope, evidence, ...summary } of db.prepare(periodIntervals).all(params)) {
    if (scope === 'delivery' || scope === 'recovery') result[scope] = summary as FlowInterval
    if (evidence) result.items = JSON.parse(String(evidence))
  }
  for (const { scope, evidence, ...summary } of db.prepare(periodDispatches).all(params)) {
    if (scope === 'deploy' || scope === 'rollback') result[scope] = summary as FlowDispatch
    if (evidence) result.items = JSON.parse(String(evidence))
  }
  return result
}
