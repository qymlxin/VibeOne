import type { DatabaseSync } from 'node:sqlite'
import {
  pageSize,
  queues,
  type FlowReport,
  type FlowRow,
  type FlowSelection,
} from '../../packages/contracts/flow.ts'
import { flowQuery, flowReport } from '../../packages/contracts/flow-schema.ts'
import { stages } from '../../packages/contracts/model.ts'
import { usageDates, type UsageWindow } from '../../packages/contracts/usage.ts'
import { authorize, digest } from './config.ts'
import type { Context } from './context.ts'
import { conflict } from './errors.ts'
import { periodFacts } from './flow-period.ts'

const unresolved = "project=:project AND kind='incident' AND status IN ('open','acknowledged')"
// An unresolved incident can affect a requirement even without an environment.
// Membership uses one indexed list. A join could multiply rows or scan the list per requirement.
export const openQueue = `
  WITH pending AS (
    SELECT q.id,q.updated AS at,q.status AS state,
      coalesce(q.due<:today,0) AS overdue,
      q.id IN (
        SELECT requirement FROM records INDEXED BY by_state
        WHERE ${unresolved} AND requirement IS NOT NULL
      ) AS blocked
    FROM requirement_queue q
    WHERE q.project=:project AND q.status NOT IN ('done','withdrawn')
  )`

function currentWork(db: DatabaseSync, project: string, today: string, selection: FlowSelection) {
  const { scope, stage, offset } = selection
  const totals = db
    .prepare(
      openQueue +
        `
   SELECT state,count(*) AS backlog,sum(overdue) AS overdue,sum(blocked) AS blocked
   FROM pending GROUP BY state
 `,
    )
    .all({ project, today })
  const counts = stages
    .filter((s) => s !== 'done')
    .map((stage) => {
      const row = totals.find((r) => r.state === stage)
      return {
        stage,
        backlog: Number(row?.backlog ?? 0),
        blocked: Number(row?.blocked ?? 0),
        overdue: Number(row?.overdue ?? 0),
      }
    })
  const active = Number(
    db
      .prepare('SELECT count(*) AS n FROM records INDEXED BY by_state WHERE ' + unresolved)
      .get({ project })?.n,
  )
  let items: FlowRow[] = []
  if (scope === 'active') {
    items = db
      .prepare(
        `
    SELECT id,status AS state,json_extract(body,'$.createdAt') AS at
    FROM records INDEXED BY by_state WHERE ${unresolved}
    ORDER BY at,id LIMIT ${pageSize} OFFSET :offset
  `,
      )
      .all({ project, offset })
      .map((row) => ({
        id: String(row.id),
        at: String(row.at),
        state: row.state as FlowRow['state'],
      }))
  } else if (queues.some((key) => scope === key)) {
    const rows = db
      .prepare(
        openQueue +
          `
    SELECT * FROM pending WHERE (:stage IS NULL OR state=:stage)
    AND (:scope='backlog' OR (:scope='blocked' AND blocked) OR (:scope='overdue' AND overdue))
    ORDER BY at,id LIMIT ${pageSize} OFFSET :offset
  `,
      )
      .all({ project, today, offset, stage: stage ?? null, scope })
    items = rows.map((row) => ({
      id: String(row.id),
      at: String(row.at),
      state: row.state as FlowRow['state'],
      blocked: !!row.blocked,
      overdue: !!row.overdue,
    }))
  }
  return { stages: counts, active, items }
}

function pageCount(facts: Omit<FlowReport, 'page'>, { scope, stage }: FlowSelection) {
  switch (scope) {
    case 'delivery':
    case 'recovery':
      return facts[scope].total
    case 'active':
      return facts.active
    case 'deploy':
    case 'rollback': {
      const { succeeded, failed, unconfirmed } = facts[scope]
      return succeeded + failed + unconfirmed
    }
    default:
      return facts.stages.reduce(
        (sum, row) => sum + (!stage || stage === row.stage ? row[scope] : 0),
        0,
      )
  }
}

export function flow(
  { member, store, project }: Context,
  query: unknown,
  demo: boolean,
): FlowReport {
  authorize(member, 'product')
  const parsed = flowQuery.parse(query)
  const { scope, stage } = parsed,
    days = Number(parsed.days) as UsageWindow,
    offset = Number(parsed.offset)
  const selection = { scope, stage, days, offset }
  const p = project.id,
    db = store.db,
    captured = store.now(),
    today = captured.slice(0, 10)
  const from = usageDates(captured, days)[0] + 'T00:00:00.000Z'
  const seq =
    db.prepare('SELECT seq FROM audit WHERE project=? ORDER BY seq DESC LIMIT 1').get(p)?.seq ?? 0
  const format = 'io.vibeone.project-flow.v1'
  const revision = digest(JSON.stringify([format, p, days, today, seq]))
  if (parsed.revision && revision !== parsed.revision)
    conflict('项目记录或 UTC 日期已变化，请刷新后重新核对')
  const { items: periodRows, ...period } = periodFacts(db, {
    project: p,
    from,
    captured,
    scope,
    offset,
  })
  const { items: currentRows, ...current } = currentWork(db, p, today, selection)
  const facts = {
    format,
    project: p,
    days,
    demo,
    captured,
    from,
    revision,
    ...period,
    ...current,
  } as const
  const page = {
    scope,
    offset,
    ...(stage ? { stage } : {}),
    total: pageCount(facts, selection),
    items: periodRows.length ? periodRows : currentRows,
  }
  return flowReport.parse({ ...facts, page })
}
