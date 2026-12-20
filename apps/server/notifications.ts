import type { ProjectTally } from '../../packages/contracts/project-notices.ts'
import { allowed, coordinator } from '../../packages/contracts/model.ts'
import {
  notificationLimit,
  type NotificationCommand,
  type NotificationQuery,
  type NotificationPage,
} from '../../packages/contracts/notifications.ts'
import { digest } from './config.ts'
import type { Context } from './context.ts'
import { products, reviewers, operators } from './notification-index.ts'
import { conflict, notFound } from './errors.ts'

// Action assignments are visible immediately, with new phases at due and overdue.
const phase = `(CASE WHEN t.due='' THEN 0 WHEN t.kind='incident'
 THEN (t.due<=:today)+(t.due<:today) ELSE (t.due<:today) END)`
const unread = '(r.phase IS NULL OR r.phase<' + phase + ')'
const eligible = `t.project=:project AND t.recipient IN (:member,:product,:reviewer,:operator)
 AND (t.due<=:today OR t.kind='incident')
 AND (t.kind<>'incident' OR :operator IS NOT NULL OR (:working=1 AND json_extract(t.source,'$.event')='action'))
 AND (t.kind<>'finding' OR :working=1)
 AND (t.kind<>'review' OR (:separate=0 AND t.production=0)
   OR NOT EXISTS (SELECT 1 FROM json_each(t.restricted) WHERE value=:member))`
const audience =
  `FROM notification_topics t
 LEFT JOIN notification_reads r ON t.id=r.topic AND r.project=t.project AND r.member=:member
 WHERE ` + eligible
const effectiveTime = `CASE WHEN t.due='' OR t.due>:today THEN t.at
 ELSE max(t.at,date(t.due, CASE WHEN t.due<:today THEN '+1 day' ELSE '+0 days' END)||'T00:00:00.000Z') END`
function scope({ member, project }: Context, today: string) {
  return {
    project: project.id,
    member: member.id,
    product: allowed(member, 'product') ? products : null,
    reviewer: allowed(member, 'reviewer') ? reviewers : null,
    working: Number(coordinator(member)),
    operator: allowed(member, 'operator') ? operators : null,
    separate: Number(project.separateReviews),
    today,
  }
}
type Scope = ReturnType<typeof scope>
// A consistency check for page/session changes. Authorization always comes from the live context.
function stamp(view: Scope, through: number) {
  return digest(JSON.stringify([view, through]))
}
function overview(ctx: Context, view: Scope) {
  const row = ctx.store.db
    .prepare(`SELECT COUNT(*) n,MAX(t.id) latest,SUM(${unread}) pending ${audience}`)
    .get(view)!
  return { all: Number(row.n), unread: Number(row.pending), through: Number(row.latest) }
}
function revision(view: Scope, totals: ReturnType<typeof overview>) {
  return digest(JSON.stringify([view, totals]))
}
export function unreadByProject(ctx: Context, today: string): ProjectTally {
  const row = ctx.store.db
    .prepare(
      `SELECT COUNT(*) n,
    SUM(t.kind IN ('review','finding')) reviews,
    SUM(t.kind='incident') incidents,
    SUM(t.kind='deadline') deadlines ${audience} AND ${unread}`,
    )
    .get(scope(ctx, today))!
  return {
    id: ctx.project.id,
    unread: Number(row.n),
    reviews: Number(row.reviews),
    incidents: Number(row.incidents),
    deadlines: Number(row.deadlines),
  }
}
export function notificationSummary(ctx: Context) {
  const view = scope(ctx, ctx.store.now().slice(0, 10))
  const totals = overview(ctx, view)
  return { unread: totals.unread, revision: revision(view, totals) }
}
export function notifications(
  ctx: Context,
  { kind, state, offset }: NotificationQuery,
): NotificationPage {
  const today = ctx.store.now().slice(0, 10)
  const view = scope(ctx, today)
  const totals = overview(ctx, view)
  const { all, unread: pending, through } = totals
  const params = kind === 'all' ? view : { ...view, kind }
  const filter =
    audience +
    (kind === 'all' ? '' : ' AND t.kind=:kind') +
    (state === 'unread' ? ' AND ' + unread : '')
  const { db } = ctx.store
  const total =
    kind === 'all'
      ? state === 'unread'
        ? pending
        : all
      : Number(db.prepare('SELECT COUNT(*) n ' + filter).get(params)?.n)
  // Keep requirement JSON off the workspace count path. Only fetch titles for this page.
  const data = db
    .prepare(
      `WITH page AS MATERIALIZED (
   SELECT t.id,t.requirement,${effectiveTime} AS at,${unread} AS pending
   ${filter} ORDER BY at DESC,t.id DESC LIMIT :size OFFSET :offset)
   SELECT p.*,t.source,json_extract(w.body,'$.title') title,
      CASE WHEN t.kind='incident' THEN w.requirement ELSE p.requirement END AS linked FROM page p
   CROSS JOIN notification_topics t CROSS JOIN records w
   WHERE t.id=p.id AND t.project=:project AND w.project=:project
    AND w.kind=CASE WHEN t.kind='incident' THEN 'incident' ELSE 'requirement' END
    AND w.id=CASE WHEN t.kind='incident' THEN json_extract(t.source,'$.incident') ELSE p.requirement END
    ORDER BY p.at DESC,p.id DESC`,
    )
    .all({ ...params, size: notificationLimit, offset })
  return {
    all,
    unread: pending,
    total,
    through,
    today,
    offset,
    stamp: stamp(view, through),
    revision: revision(view, totals),
    items: data.map((row) => ({
      id: Number(row.id),
      read: !row.pending,
      requirement: row.linked ? String(row.linked) : undefined,
      title: String(row.title),
      at: String(row.at),
      source: JSON.parse(String(row.source)),
    })),
  }
}
export function acknowledge(ctx: Context, c: NotificationCommand) {
  const view = scope(ctx, c.today)
  const single = c.type === 'notification.read'
  if (
    c.today > ctx.store.now().slice(0, 10) ||
    c.stamp !== stamp(view, c.through) ||
    (single && c.id > c.through)
  )
    conflict('通知范围已变化，请刷新后重试')
  // The observed day bounds the SELECT as well as the phase. Never acknowledge a later UTC phase
  // or a replacement topic. A delayed request cannot undo a newer receipt.
  const result = ctx.store.db
    .prepare(
      `INSERT INTO notification_reads(topic,project,member,phase)
   SELECT t.id,t.project,:member,${phase} FROM notification_topics t
   WHERE ${eligible} AND t.id${single ? '=' : '<='}:maximum
   ON CONFLICT(topic,project,member) DO UPDATE SET phase=max(notification_reads.phase,excluded.phase)`,
    )
    .run({ ...view, maximum: single ? c.id : c.through })
  if (single && !result.changes) notFound()
  return { id: String(single ? c.id : c.through) }
}
