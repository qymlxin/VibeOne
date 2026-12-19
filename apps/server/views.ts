import { z } from 'zod'
import type { SQLInputValue } from 'node:sqlite'
import type {
  Workspace,
  Detail,
  Head,
  Integration,
  Page,
  QueueMap,
  QueueName,
} from '../../packages/contracts/views.ts'
import {
  allowed,
  type Member,
  sources,
  type Requirement,
  type Run,
} from '../../packages/contracts/model.ts'
import { hasReplySource, pendingReplies } from './source-replies.ts'
import { draftTarget } from './bot.ts'
import { allowedEngine, capacity } from './capacity.ts'
import { canEditDependencies } from './dependencies.ts'
import { dependencyGroup, dependencyScope, dependencySummary } from './dependency-views.ts'
import { activeWork, personalWork } from './workload.ts'
import { notificationSummary } from './notifications.ts'
import { withdrawalLock } from './withdrawal.ts'
import { activeIteration } from './iteration-views.ts'
import { linkedRequirements } from '../../packages/contracts/links.ts'
import type { Context } from './context.ts'
import type { ChatConnections } from './chat.ts'
import type { Runs } from './runs.ts'
import { supplementReview } from './business-upgrades.ts'
import { observationBlocks } from './releases.ts'
import { boundImage, boundRuntime, pathBusinessIssue } from './config.ts'
import { holder } from './environments.ts'
import { previewRuntime } from './telemetry.ts'
import { publicTarget } from '../../packages/contracts/merge.ts'
import { latestBuild } from './builds.ts'
import { manualState } from '../../packages/contracts/topology.ts'
import { monitorView } from './monitor.ts'
import { resourceRevision } from './probes.ts'
import { promotionView } from './promotions.ts'

export const pageQuery = z
  .strictObject({
    kind: z.enum(['requirement', 'intake', 'incident', 'run', 'delivery', 'audit', 'probe']),
    scope: z
      .enum([
        'all',
        'active',
        'withdrawn',
        'dependencies',
        'linkable',
        'following',
        'mine',
        'reviews',
        'releases',
        'pending',
        'linked',
        'dismissed',
        'resolved',
        'corrective',
        'awaitingReview',
        'failed',
      ])
      .default('all'),
    q: z.string().trim().max(180).default(''),
    resource: z.string().max(64).optional(),
    conversation: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .describe(
        'Exact conversation key from a verified chat intake item. Only applies to kind=intake.',
      )
      .optional(),
    batch: z
      .uuid()
      .describe('Exact import receipt for historical inbox items. Only applies to kind=intake.')
      .optional(),
    source: z.enum(sources).describe('Intake channel. Only applies to kind=intake.').optional(),
    offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
    limit: z.coerce.number().int().min(1).max(100).default(40),
  })
  .refine(
    (q) => !['withdrawn', 'linkable', 'dependencies'].includes(q.scope) || q.kind === 'requirement',
  )
  .refine((q) => !['corrective', 'awaitingReview'].includes(q.scope) || q.kind === 'incident')
  .refine((q) => (q.source === undefined && q.conversation === undefined) || q.kind === 'intake')
  .refine(
    (q) =>
      !q.batch || (q.kind === 'intake' && !q.conversation && (!q.source || q.source === 'csv')),
  )
type Query = z.infer<typeof pageQuery>
function header(row: Requirement, member?: Member, locked = false): Head {
  const { id, stage, title, owner, updatedAt, priority, due, version } = row
  const last = row.releases.at(-1)
  return {
    id,
    stage,
    ...(row.status && { status: row.status }),
    title,
    owner,
    updatedAt,
    priority,
    due,
    version,
    assignment: member ? personalWork(row, member, locked) : undefined,
    release: last && { state: last.state, environment: last.environment, artifact: last.artifact },
  }
}
function summary({
  steps: _steps,
  result: _result,
  runtime: _runtime,
  incident: _incident,
  ...rest
}: Run) {
  return rest
}
const auditFilter = " AND instr(lower(actor||' '||subject||' '||type||' '||note),lower(?))>0"
function buildFilter({ project, member }: Context, query: Query) {
  const { kind, q, scope, resource } = query
  let where = 'project=?'
  let sort = 'updated DESC,rowid DESC'
  const values: SQLInputValue[] = [project.id]
  if (kind === 'audit') {
    if (q) {
      where += auditFilter
      values.push(q)
    }
    return { values, where, table: 'audit', sort: 'seq DESC' }
  }
  if (kind === 'requirement') {
    sort = 'updated DESC,ordinal DESC'
    if (scope === 'dependencies') {
      where += dependencyScope
      values.push(project.id, project.id)
    }
    if (scope === 'withdrawn') where += " AND status='withdrawn'"
    if (scope === 'linkable') where += " AND status<>'withdrawn'"
    if (scope === 'active') where += " AND status NOT IN ('done','withdrawn')"
    if (scope === 'mine') {
      where += ` AND status NOT IN ('done','withdrawn') AND id IN (
        SELECT id FROM requirement_queue WHERE project=? AND owner=?
        UNION ALL SELECT id FROM requirement_people WHERE project=? AND person=? AND relation='open'
      )`
      values.push(project.id, member.id, project.id, member.id)
      sort = "priority ASC,coalesce(due,'9999-99-99') ASC," + sort
    }
    if (scope === 'following') {
      where += ' AND id IN (SELECT requirement FROM favorites WHERE project=? AND member=?)'
      values.push(project.id, member.id)
    }
    if (scope === 'reviews') {
      if (!allowed(member, 'reviewer')) where += ' AND 0'
      // Match reviewConflict and release approvals before counting or paging.
      where +=
        " AND needs_review=1 AND status<>'withdrawn' AND NOT (approving=1 AND (production=1 OR ?=1) AND proposed_by=?)"
      values.push(Number(project.separateReviews), member.id)
      if (project.separateReviews) {
        where += ` AND (status NOT IN ('review','codeReview','acceptance') OR (
          coalesce(submitter,'')<>? AND (status<>'review' OR coalesce(author,'')<>?)
          AND (status='review' OR id NOT IN (
            SELECT id FROM requirement_people WHERE project=? AND person=? AND relation='completed'
          ))
        ))`
        values.push(member.id, member.id, project.id, member.id)
      }
    }
    if (scope === 'releases') where += " AND released=1 AND status<>'withdrawn'"
    if (resource) {
      where += ' AND resource=?'
      values.push(resource)
    }
    if (q) {
      where += " AND instr(lower(id||' '||title),lower(?))>0"
      values.push(q)
    }
    return { values, where, table: 'requirement_queue', sort }
  }
  where += ' AND kind=?'
  values.push(kind)
  if (scope === 'active' && kind === 'incident') where += " AND status IN ('open','acknowledged')"
  else if (scope === 'awaitingReview' && kind === 'incident')
    where += " AND status='resolved' AND json_extract(body,'$.review.revision') IS NULL"
  else if (scope === 'corrective' && kind === 'incident')
    where += " AND status='resolved' AND json_extract(body,'$.review.pending')>0"
  else if (scope === 'mine' && kind === 'incident') {
    where += ` AND (
      (status='acknowledged' AND coalesce(json_extract(body,'$.coordinator.id'),json_extract(body,'$.acknowledgedBy.id'))=?)
      OR (status='resolved' AND EXISTS(SELECT 1 FROM json_each(body,'$.review.owners') WHERE value=?))
    )`
    values.push(member.id, member.id)
  } else if (scope === 'active' && kind === 'run')
    where += " AND status IN ('queued','running','cancelling')"
  else if (scope !== 'all') {
    where += ' AND status=?'
    values.push(scope)
  }
  if (kind === 'intake' && query.conversation) {
    where += " AND json_extract(body,'$.conversation')=?"
    values.push(query.conversation)
  }
  if (kind === 'intake' && query.batch) {
    // The bounded receipt selects up to 200 inbox IDs via the composite record key.
    where += ` AND id IN (
      SELECT j.value FROM records r, json_each(r.body,'$.entries') j
      WHERE r.project=? AND r.kind='ticketImport' AND r.id=?
    ) AND json_extract(body,'$.source')='csv' AND json_extract(body,'$.imported.batch')=?`
    values.push(project.id, query.batch, query.batch)
    sort = "json_extract(body,'$.imported.line'),rowid"
  } else if (kind === 'intake' && query.source) {
    where += " AND json_extract(body,'$.source')=?"
    values.push(query.source)
  }
  if (resource) {
    where += ' AND resource=?'
    values.push(resource)
  }
  if (q) {
    const text =
      kind === 'run'
        ? "requirement||' '||json_extract(body,'$.role')||' '||json_extract(body,'$.engine')"
        : 'body'
    where += ' AND instr(lower(' + text + '),lower(?))>0'
    values.push(q)
  }
  return { where, values, table: 'records', sort }
}
function count(ctx: Context, query: Query) {
  const { where, values, table } = buildFilter(ctx, query)
  return Number(
    ctx.store.db.prepare('SELECT COUNT(*) n FROM ' + table + ' WHERE ' + where).get(...values)?.n,
  )
}
export function page(ctx: Context, query: Query): Page<QueueMap[QueueName]> {
  const { where, values, table, sort } = buildFilter(ctx, query)
  // Resolve only the selected page from authoritative records using their composite key.
  const fields =
    table === 'requirement_queue'
      ? "id,(SELECT r.body FROM records r WHERE r.project=requirement_queue.project AND r.kind='requirement' AND r.id=requirement_queue.id) AS body"
      : table === 'records'
        ? 'body'
        : '*'
  const rows = ctx.store.db
    .prepare(
      'SELECT ' +
        fields +
        ' FROM ' +
        table +
        ' WHERE ' +
        where +
        ' ORDER BY ' +
        sort +
        ' LIMIT ? OFFSET ?',
    )
    .all(...values, query.limit, query.offset)
  const locks =
    query.kind === 'requirement' && query.scope === 'mine'
      ? activeWork(
          ctx,
          rows.map((row) => String(row.id)),
        )
      : undefined
  const items = rows.map((row) => {
    if (table === 'audit')
      return {
        ...row,
        actor: JSON.parse(String(row.actor)),
        requirement: row.requirement ?? undefined,
      }
    const record = JSON.parse(String(row.body))
    if (query.kind === 'requirement')
      return header(record, locks ? ctx.member : undefined, locks?.has(record.id))
    if (query.kind === 'run') return summary(record)
    return record
  })
  if (query.kind === 'requirement') {
    const active = (items as Head[]).filter(
      (item) => item.stage !== 'done' && item.status !== 'withdrawn',
    )
    const related = dependencySummary(
      ctx,
      active.map((item) => item.id),
    )
    for (const item of active) {
      const counts = related.get(item.id)
      if (counts) item.dependencies = { waiting: counts.waiting.length, blocking: counts.blocking }
    }
  }
  return { items, offset: query.offset, total: count(ctx, query) }
}

export function workspace(ctx: Context, runs: Runs, chat: ChatConnections): Workspace {
  const { store, project, member } = ctx,
    p = project.id
  const dependencies = new Map((project.dependencies ?? []).map((r) => [r.id, r.dependsOn]))
  const captured = Date.parse(store.now())
  const available = runs.available(p).filter((e) => allowedEngine(project, e))
  const personal = notificationSummary(ctx)
  const favorites = store.db
    .prepare('SELECT requirement FROM favorites WHERE project=? AND member=?')
    .all(p, member.id)
    .map((row) => String(row.requirement))
  const wecom = project.wecom ? chat.status(p, 'wecom') : 'disabled'
  const wecomCheck = project.wecom && allowed(member, 'admin') ? chat.wecomCheck(p) : undefined
  const integrations: Integration[] = [
    ...(['codex', 'claude'] as const).map((id) => ({
      id,
      name: id === 'codex' ? 'Codex' : 'Claude Code',
      kind: 'engine' as const,
      status: !allowedEngine(project, id)
        ? ('restricted' as const)
        : available.includes(id)
          ? ('connected' as const)
          : project.runnerKey
            ? ('disconnected' as const)
            : ('disabled' as const),
      description: id === 'codex' ? 'Codex SDK' : 'Claude Agent SDK',
    })),
    {
      id: 'feishu',
      name: '飞书',
      kind: 'chat',
      status: chat.status(p, 'feishu'),
      description: 'im.message.receive_v1',
    },
    {
      id: 'dingtalk',
      name: '钉钉',
      kind: 'chat',
      status: chat.status(p, 'dingtalk'),
      description: 'DingTalk Stream',
    },
    {
      id: 'wecom',
      name: '企业微信',
      kind: 'chat',
      status: project.wecom && wecom === 'disabled' ? 'configured' : wecom,
      description: '官方智能机器人 · 只读文本',
      ...(wecomCheck ? { wecomCheck } : {}),
    },
    {
      id: 'github',
      name: 'GitHub Issues',
      kind: 'issue',
      status: project.github ? 'configured' : 'disabled',
      description: project.github?.repository ?? 'Webhook',
    },
    {
      id: 'jira',
      name: 'Jira Cloud',
      kind: 'issue',
      status: project.jira ? 'configured' : 'disabled',
      description: project.jira
        ? '项目 ' + project.jira.projectKey + ' · 工单创建'
        : '签名 Webhook',
    },
    {
      id: 'gitlab',
      name: 'GitLab Issues',
      kind: 'issue',
      status: project.gitlab ? 'configured' : 'disabled',
      description: project.gitlab
        ? '项目 ' + project.gitlab.projectId + ' · Standard Webhooks'
        : 'Standard Webhooks',
    },
    {
      id: 'intake',
      name: 'CloudEvents',
      kind: 'event',
      status: project.intakeKey ? 'configured' : 'disabled',
      description: 'io.vibeone.intake.requested',
    },
    {
      id: 'bot',
      name: '需求整理机器人',
      kind: 'draft',
      status: project.bot ? 'configured' : 'disabled',
      description: project.bot
        ? project.bot.provider === 'enterprise'
          ? '企业自有接口 · 需求草稿 v1'
          : (project.bot.provider === 'ark' ? '火山方舟' : '阿里云百炼') + ' · ' + project.bot.model
        : '企业自有接口 / 火山方舟 / 阿里云百炼',
    },
    {
      id: 'builds',
      name: '构建检查',
      kind: 'build',
      status: project.quality ? 'configured' : 'disabled',
      description: 'CDEvents 0.5 · build.finished',
    },
    {
      id: 'metrics',
      name: 'Prometheus',
      kind: 'metric',
      status: project.metricsKey ? 'configured' : 'disabled',
      description: '/api/metrics/' + project.id,
    },
    {
      id: 'alerts',
      name: 'Alertmanager',
      kind: 'alert',
      status: project.alertKey ? 'configured' : 'disabled',
      description: 'Webhook v4',
    },
    ...project.subscriptions.map((s) => ({
      id: 'plugin-' + s.id,
      name: s.name,
      kind: 'plugin' as const,
      status: 'configured' as const,
      description: s.events.join(' · '),
    })),
  ]
  return {
    project: { id: p, name: project.name },
    member,
    members: project.members,
    separateReviews: project.separateReviews,
    requirePrototype: project.requirePrototype,
    quality: project.quality && {
      required: project.quality.required,
      merge: project.quality.merge && publicTarget(project.quality.merge),
      requireRunnerTree: project.quality.requireRunnerTree,
      source: project.quality.source,
      package: project.quality.package,
    },
    favorites,
    available,
    capacity: capacity(store, project),
    sourceReplies: pendingReplies(ctx),
    draftBot: project.bot?.provider,
    draftTarget: allowed(member, 'product') ? draftTarget(project) : undefined,
    integrations,
    notificationRevision: personal.revision,
    counts: {
      notifications: personal.unread,
      pending: store.count(p, 'intake', 'pending'),
      reviews: count(ctx, pageQuery.parse({ kind: 'requirement', scope: 'reviews' })),
      incidents: store.count(p, 'incident', 'open') + store.count(p, 'incident', 'acknowledged'),
      runs:
        store.count(p, 'run', 'queued') +
        store.count(p, 'run', 'running') +
        store.count(p, 'run', 'cancelling'),
    },
    environments: project.environments.map(({ id, name, production, checks, delivery }) => ({
      occupiedBy: holder(store, p, id)?.requirement,
      image: boundImage(project, id),
      runtime: boundRuntime(project, id)?.target,
      runtimeResource: boundRuntime(project, id)?.id,
      businessIssue: pathBusinessIssue(project, id),
      id,
      name,
      production,
      checks,
      delivery,
    })),
    resources: project.resources.map((r) => {
      const { id, name, owner, environment, type } = r
      const snapshot = store.list(p, 'probe', { resource: id, limit: 1 })[0]
      const latest = snapshot?.resourceRevision === resourceRevision(r) ? snapshot : undefined
      return {
        id,
        name,
        owner,
        environment,
        type,
        ...(r.type === 'http' && r.acceptance ? { business: r.acceptance.kind } : {}),
        ...(r.type === 'kubeobject' ? { objectKind: r.target.kind } : {}),
        ...(r.type === 'prometheus' && r.window ? { windowSeconds: r.window.seconds } : {}),
        ...(r.type === 'node' && r.capacity ? { checksMount: true as const } : {}),
        monitor: monitorView(store, project, id),
        latest,
        manual: manualState(latest, captured),
        dependsOn: dependencies.get(id),
      }
    }),
    latest: store.history(p, { limit: 1 })[0]?.seq ?? 0,
  }
}
// Keep a proposal available across retests, only for the current code submission.
function testPlan(ctx: Context, item: Requirement): Detail['testPlan'] {
  if (item.stage !== 'acceptance' || !item.submittedRevision) return
  const row = ctx.store.db
    .prepare(
      `SELECT id, json_extract(body,'$.result.cases') AS cases
 FROM records WHERE project=? AND kind='run' AND requirement=? AND status='succeeded'
 AND json_extract(body,'$.role')='qa'
 AND json_extract(body,'$.revision') BETWEEN ? AND ?
 AND json_type(body,'$.result.cases')='array'
 ORDER BY updated DESC,rowid DESC LIMIT 1`,
    )
    .get(ctx.project.id, item.id, item.submittedRevision, item.version)
  if (row) return { run: String(row.id), cases: JSON.parse(String(row.cases)) }
}
// Project each direction separately so both sides can use their lookup indexes.
export function links(ctx: Context, id: string, offset = 0, limit = 40) {
  const { store, project } = ctx
  const sql = `WITH related AS (
    SELECT 'origin' AS direction,origin AS ref, via,subject,reason,originVersion,linked
      FROM requirement_links WHERE project=? AND target=?
    UNION ALL
    SELECT 'followUp',target,via,subject,reason,originVersion,linked
      FROM requirement_links WHERE project=? AND origin=?
 ), matched AS (
    SELECT direction,via,subject,reason,originVersion,linked,r.id, r.status AS state,json_extract(r.body,'$.stage') AS stage,json_extract(r.body,'$.title') AS title
    FROM related JOIN records r ON r.project=? AND r.kind='requirement' AND r.id=related.ref
 )`
  const values = [project.id, id, project.id, id, project.id]
  const rows = store.db
    .prepare(
      sql +
        `
    SELECT direction,via,subject,reason,originVersion,id,state,stage,title,count(*) OVER() AS total
    FROM matched ORDER BY direction DESC,linked DESC,via,subject LIMIT ? OFFSET ?`,
    )
    .all(...values, limit, offset)
  const total =
    rows[0]?.total ??
    (offset === 0
      ? 0
      : store.db.prepare(sql + ' SELECT count(*) AS n FROM matched').get(...values)!.n)
  return linkedRequirements.parse({
    offset,
    total,
    items: rows.map(({ total: _total, state, ...row }) => ({
      ...row,
      ...(state === 'withdrawn' && { status: state }),
      originVersion: row.originVersion ?? undefined,
    })),
  })
}

export function detail(ctx: Context, id: string): Detail {
  const { store, project } = ctx,
    p = project.id
  const item = store.get(p, 'requirement', id)
  const filter = { requirement: id }
  const release = item.releases.at(-1)
  return {
    item,
    dependencies: dependencyGroup(ctx, id),
    dependencyEditable: canEditDependencies(ctx, item),
    links: links(ctx, id, 0, 2),
    withdrawalLock:
      allowed(ctx.member, 'product') && item.stage !== 'done' && item.status !== 'withdrawn'
        ? withdrawalLock(ctx, item)
        : undefined,
    iteration: activeIteration(ctx, id),
    replySource: hasReplySource(ctx, id),
    intakeDraft: store.db
      .prepare(
        "SELECT id FROM records WHERE project=? AND kind='intakeDraft' AND requirement=? AND status='adopted'",
      )
      .get(p, id)?.id as string | undefined,
    promotion: promotionView(project, item),
    hasEvidence:
      item.stage === 'done' &&
      !!store.db
        .prepare("SELECT 1 FROM records WHERE project=? AND kind='evidence' AND id=?")
        .get(p, id),
    testPlan: testPlan(ctx, item),
    build: latestBuild(store, project, item),
    runtime: previewRuntime(ctx, item),
    sources: store.list(p, 'intake', filter),
    runs: store.list(p, 'run', { ...filter, limit: 100 }).map(summary),
    events: store.history(p, filter),
    comments: store.list(p, 'comment', { ...filter, limit: 100 }),
    incidents: store.list(p, 'incident', filter),
    businessReview: release?.state === 'observing' ? supplementReview(ctx, release) : undefined,
    blocks: release?.state === 'observing' ? observationBlocks(store, project, item) : [],
  }
}
