import { z } from 'zod'
import {
  dependencyPageSize,
  maxDependencyGroup,
  maxDependencyLinks,
  type Dependency,
  type DependencyGroup,
  type DependencyHistory,
  type DependencyPeer,
} from '../../packages/contracts/dependencies.ts'
import type { Page } from '../../packages/contracts/views.ts'
import { authorize } from './config.ts'
import type { Context } from './context.ts'
import { dependencyRevision, canEditDependencies } from './dependencies.ts'
import { pendingDependencies, pendingDownstream, pendingQueue } from './dependency-index.ts'
import { requireThat } from './errors.ts'

const offset = z.coerce.number().int().min(0).max(1_000_000).default(0)
export const dependencyQuery = z.discriminatedUnion('view', [
  z.strictObject({ view: z.literal('history'), offset }),
  z.strictObject({
    view: z.literal('candidates'),
    offset,
    q: z.string().trim().max(180).default(''),
  }),
])

// The active pool only counts work still in progress. A withdrawn prerequisite
// continues to block its active downstream. The detail keeps both directions.
export const dependencyScope = `
 AND status NOT IN ('done','withdrawn') AND id IN (
   WITH active AS MATERIALIZED (
    SELECT p.downstream,p.upstream FROM (${pendingQueue}) p
    CROSS JOIN requirement_queue q
    WHERE q.project=? AND q.id=p.downstream AND q.status NOT IN ('done','withdrawn')
   )
   SELECT downstream FROM active UNION ALL SELECT upstream FROM active
 )`

// Start from the selected page or iteration, never from every project link.
const counts = `
 WITH selected(id) AS (SELECT value FROM json_each(:keys))
 SELECT s.id,p.upstream FROM selected s CROSS JOIN (${pendingDependencies}) p
 WHERE p.downstream=s.id
 UNION ALL
 SELECT s.id,NULL FROM selected s CROSS JOIN (${pendingDownstream}) p
 CROSS JOIN requirement_queue q
 WHERE p.upstream=s.id AND q.project=:project AND q.id=p.downstream AND q.status NOT IN ('done','withdrawn')`

export function dependencySummary({ store, project }: Context, ids: string[]) {
  const result = new Map<string, { waiting: string[]; blocking: number }>()
  if (!ids.length) return result
  const rows = store.db.prepare(counts).all({ project: project.id, keys: JSON.stringify(ids) })
  for (const row of rows) {
    const id = String(row.id)
    const entry = result.get(id) ?? { waiting: [], blocking: 0 }
    if (row.upstream === null) entry.blocking++
    else entry.waiting.push(String(row.upstream))
    result.set(id, entry)
  }
  for (const entry of result.values()) entry.waiting.sort()
  return result
}

const peerColumns = `q.id,q.title,q.version,q.owner,q.status,
 CASE WHEN q.status='withdrawn' THEN (
   SELECT json_extract(r.body,'$.stage') FROM records r WHERE r.project=q.project AND r.kind='requirement' AND r.id=q.id
 ) ELSE q.status END AS stage`

function peer({ project }: Context, row: Record<string, unknown>): DependencyPeer {
  return {
    id: String(row.id),
    title: String(row.title),
    version: Number(row.version),
    ownerName: project.members.find((m) => m.id === row.owner)?.name ?? String(row.owner),
    stage: row.stage as DependencyPeer['stage'],
    ...(row.status === 'withdrawn' && { status: 'withdrawn' as const }),
  }
}

const current = `
 SELECT p.direction,e.body,${peerColumns}
 FROM (
   SELECT 'waiting' AS direction,edge,upstream AS peer FROM (${pendingDependencies}) WHERE downstream=:id
   UNION ALL
   SELECT 'blocking',edge,downstream FROM (${pendingDownstream}) WHERE upstream=:id
 ) p CROSS JOIN records e CROSS JOIN requirement_queue q
 WHERE e.rowid=p.edge AND q.project=:project AND q.id=p.peer
 ORDER BY e.updated DESC,e.rowid DESC`

// Restrict each direction by its own index before sorting or loading any decisions.
const history = `
 SELECT 'waiting' AS direction,e.rowid AS edge,e.updated,json_extract(e.body,'$.upstream') AS peer
 FROM records e INDEXED BY by_requirement
 WHERE e.project=:project AND e.kind='dependency' AND e.requirement=:id
   AND (e.status='removed' OR EXISTS (
    SELECT 1 FROM requirement_queue q WHERE q.project=:project AND q.id=json_extract(e.body,'$.upstream') AND q.status='done'
   ))
 UNION ALL
 SELECT 'blocking',e.rowid,e.updated,e.requirement FROM records e INDEXED BY dependency_history
 WHERE e.project=:project AND e.kind='dependency' AND json_extract(e.body,'$.upstream')=:id
   AND (e.status='removed' OR EXISTS (
    SELECT 1 FROM requirement_queue q WHERE q.project=:project AND q.id=:id AND q.status='done'
   ))`

function link(ctx: Context, row: Record<string, unknown>) {
  const { actor, createdAt, downstreamVersion, id, reason, removed, upstreamVersion, version } =
    JSON.parse(String(row.body)) as Dependency
  return {
    actor,
    createdAt,
    downstreamVersion,
    id,
    reason,
    upstreamVersion,
    version,
    peer: peer(ctx, row),
    ...(removed && { removed }),
  }
}

export function dependencyGroup(ctx: Context, id: string): DependencyGroup {
  const db = ctx.store.db
  const args = { project: ctx.project.id, id }
  const group: DependencyGroup = {
    revision: dependencyRevision(ctx, id),
    waiting: [],
    blocking: [],
    history: Number(db.prepare('SELECT count(*) n FROM (' + history + ')').get(args)?.n),
  }
  for (const row of db.prepare(current).all(args)) {
    group[row.direction === 'waiting' ? 'waiting' : 'blocking'].push(link(ctx, row))
  }
  return group
}

function past(ctx: Context, id: string, offset: number): Page<DependencyHistory> {
  const db = ctx.store.db
  const args = { project: ctx.project.id, id }
  const total = Number(db.prepare('SELECT count(*) n FROM (' + history + ')').get(args)?.n)
  const rows = db
    .prepare(
      `
  SELECT p.direction,e.body,${peerColumns}
  FROM (${history} ORDER BY updated DESC,edge DESC LIMIT :limit OFFSET :offset) p
  CROSS JOIN records e CROSS JOIN requirement_queue q
  WHERE e.rowid=p.edge AND q.project=:project AND q.id=p.peer
  ORDER BY p.updated DESC,p.edge DESC`,
    )
    .all({ ...args, limit: dependencyPageSize, offset })
  return {
    offset,
    total,
    items: rows.map((row) => ({
      ...link(ctx, row),
      direction: row.direction === 'waiting' ? 'waiting' : 'blocking',
    })),
  }
}

// Do not offer a descendant as a prerequisite, even through withdrawn intermediates.
// The write lock repeats the full graph check on confirmation.
const candidateFilter = `
 FROM requirement_queue q WHERE q.project=:project AND q.status NOT IN ('done','withdrawn')
 AND q.id NOT IN (
   WITH RECURSIVE descendants(id) AS (
     VALUES(:id)
     UNION SELECT p.downstream FROM descendants n CROSS JOIN (${pendingDownstream}) p
     WHERE p.upstream=n.id LIMIT :bound
   )
   SELECT id FROM descendants
 )
 AND q.id NOT IN (SELECT upstream FROM (${pendingDependencies}) WHERE downstream=:id)
 AND q.id NOT IN (SELECT upstream FROM (${pendingDownstream}) GROUP BY upstream HAVING count(*)>=:fanout)
 AND instr(lower(q.id||' '||q.title),lower(:q))>0`

export function dependencyPage(ctx: Context, id: string, query: z.infer<typeof dependencyQuery>) {
  const { project, store, member } = ctx
  if (query.view === 'candidates') authorize(member, 'product')
  const item = store.get(project.id, 'requirement', id)
  const { offset } = query
  if (query.view === 'history') return past(ctx, id, offset)
  requireThat(canEditDependencies(ctx, item), '当前需求不能调整前置', 409)
  requireThat(
    (dependencySummary(ctx, [id]).get(id)?.waiting.length ?? 0) < maxDependencyLinks,
    '已达前置上限',
    409,
  )
  const args = {
    project: project.id,
    id,
    q: query.q,
    fanout: maxDependencyLinks,
    bound: maxDependencyGroup + 1,
  }
  const total = Number(store.db.prepare('SELECT count(*) n' + candidateFilter).get(args)?.n)
  const rows = store.db
    .prepare(
      'SELECT ' +
        peerColumns +
        candidateFilter +
        ' ORDER BY q.updated DESC,q.ordinal DESC LIMIT :limit OFFSET :offset',
    )
    .all({ ...args, limit: dependencyPageSize, offset })
  return { offset, total, items: rows.map((row) => peer(ctx, row)) }
}
