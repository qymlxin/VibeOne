import type { z } from 'zod'
import { buildPasses, needsHandover, type Requirement } from '../../packages/contracts/model.ts'
import { openQuestions } from '../../packages/contracts/clarifications.ts'
import { iterationPageSize } from '../../packages/contracts/iteration-limits.ts'
import type {
  Backlog,
  Iteration,
  IterationList,
  IterationSummary,
  IterationReport,
  IterationRow,
  Risk,
  backlogQuery,
  iterationQuery,
} from '../../packages/contracts/iterations.ts'
import { currentWorkload, type TeamWork } from './workload.ts'
import { dependencySummary } from './dependency-views.ts'
import { digest } from './config.ts'
import { latestBuild } from './builds.ts'
import { observationBlocks } from './releases.ts'
import type { Context } from './context.ts'

function choice({ project }: Context, item: Requirement): Backlog['items'][number] {
  const { id, title, owner, priority, stage, due, version } = item
  return {
    id,
    title,
    owner,
    ownerName: project.members.find((m) => m.id === owner)?.name ?? owner,
    priority,
    stage,
    due,
    version,
  }
}

// Open plans are bounded and own the only mutable membership list. Never scan archived rows when picking scope.
const openMembership =
  "FROM records AS plan, json_each(plan.body,'$.items') AS item WHERE plan.project=? AND plan.kind='iteration' AND plan.status='open'"
export function activeIteration({ store, project }: Context, id: string) {
  const result = store.db
    .prepare(
      "SELECT plan.id,plan.version,json_extract(plan.body,'$.name') name,json_extract(plan.body,'$.end') finish " +
        openMembership +
        ' AND item.value=? LIMIT 1',
    )
    .get(project.id, id)
  return result
    ? {
        id: String(result.id),
        version: Number(result.version),
        name: String(result.name),
        end: String(result.finish),
      }
    : undefined
}

export function availableWork(ctx: Context, { q, offset }: z.infer<typeof backlogQuery>): Backlog {
  const { project, store } = ctx
  const where =
    "FROM requirement_queue WHERE project=? AND status NOT IN ('done','withdrawn') AND id NOT IN (SELECT item.value " +
    openMembership +
    ')' +
    (q ? " AND instr(lower(id||' '||title),lower(?))>0" : '')
  const args = q ? [project.id, project.id, q] : [project.id, project.id]
  const total = Number(store.db.prepare('SELECT count(*) n ' + where).get(...args)?.n)
  const keys = store.db
    .prepare(
      'SELECT id ' +
        where +
        " ORDER BY priority,coalesce(due,'9999-99-99'), updated DESC,ordinal DESC LIMIT ? OFFSET ?",
    )
    .all(...args, iterationPageSize, offset)
  return {
    total,
    offset,
    items: keys.map((row) => choice(ctx, store.get(project.id, 'requirement', String(row.id)))),
  }
}

function summary({ store, project }: Context, plan: Iteration): IterationSummary {
  const { id, name, goal, start, end, status, version } = plan
  // A transferred requirement can complete later. Only open summaries follow the live stage.
  const delivered =
    plan.status === 'closed'
      ? plan.rows.filter((r) => r.stage === 'done').length
      : Number(
          store.db
            .prepare(
              // Start from at most one plan's keys, even if millions of completed rows share by_state.
              "SELECT count(*) n FROM json_each(?) AS ids CROSS JOIN records AS r WHERE r.project=? AND r.kind='requirement' AND r.id=ids.value AND r.status='done'",
            )
            .get(JSON.stringify(plan.items), project.id)?.n,
        )
  return { id, version, status, name, goal, start, end, total: plan.items.length, delivered }
}

export function openPlans({ store, project }: Context) {
  return store
    .list(project.id, 'iteration', { status: 'open' })
    .sort(
      (a, b) =>
        a.end.localeCompare(b.end) || a.start.localeCompare(b.start) || a.id.localeCompare(b.id),
    )
}

export function iterationPage(
  ctx: Context,
  { offset, status }: z.infer<typeof iterationQuery>,
): IterationList {
  const { project, store } = ctx
  const open = openPlans(ctx)
  const closedCount = store.count(project.id, 'iteration', 'closed')
  const page =
    status === 'closed'
      ? store.list(project.id, 'iteration', { offset, limit: iterationPageSize, status })
      : open.slice(offset, offset + iterationPageSize)
  return {
    today: store.now().slice(0, 10),
    items: page.map((plan) => summary(ctx, plan)),
    offset,
    total: status === 'closed' ? closedCount : open.length,
    openCount: open.length,
    closedCount,
  }
}

function risks({ project, store }: Context, item: Requirement): Risk[] {
  if (item.stage === 'done') return []
  const result: Risk[] = []
  if (needsHandover(project.members, item)) result.push('owner')
  if (item.stage === 'definition' && openQuestions(item.clarifications).length)
    result.push('questions')
  if (item.stage === 'design') {
    const design = item.designs.at(-1)
    if (design?.submittedPlan) result.push('design')
    if (design?.verification?.verdict === 'changes') result.push('prototype')
  }
  if (item.stage === 'development' && project.quality) {
    const build = latestBuild(store, project, item)
    if (build && build.merge?.state !== 'checking' && !buildPasses(project.quality, build))
      result.push('build')
  }
  if (item.stage === 'acceptance') {
    const latest = new Map(
      (item.checks ?? [])
        .filter((c) => c.revision === item.submittedRevision)
        .map((c) => [c.criterion, c.verdict]),
    )
    if (Array.from(latest.values()).some((verdict) => verdict !== 'passed'))
      result.push('acceptance')
  }
  if (item.stage === 'release' || item.stage === 'observation') {
    const release = item.releases.at(-1)
    if (release && ['rejected', 'failed', 'rollbackFailed', 'rolledBack'].includes(release.state))
      result.push('release')
    if (release?.attempts.at(-1)?.state === 'uncertain') result.push('receipt')
    if (
      item.stage === 'observation' &&
      release?.state === 'observing' &&
      observationBlocks(store, project, item).length
    )
      result.push('observation')
  }
  return result
}

export function iterationDetails(ctx: Context, id: string): IterationReport {
  const { project, store } = ctx
  const plan = store.get(project.id, 'iteration', id)
  const today = store.now().slice(0, 10)
  if (plan.status === 'closed')
    return {
      today,
      plan: summary(ctx, plan),
      closed: plan.closed,
      rows: plan.rows,
      targets: [],
      ...(plan.workload && { workload: plan.workload }),
    }
  return openReport(ctx, plan).report
}

export function openReport(
  ctx: Context,
  plan: Extract<Iteration, { status: 'open' }>,
): { report: IterationReport; team: TeamWork } {
  const { items, team } = currentWorkload(ctx, plan)
  const { id } = plan
  const today = ctx.store.now().slice(0, 10)
  const related = dependencySummary(ctx, plan.items)
  const rows = items.map((item): IterationRow => {
    const waiting = related.get(item.id)?.waiting
    const flags = risks(ctx, item)
    if (waiting?.length) flags.push('prerequisite')
    const deadline = item.due && item.due < plan.end ? item.due : plan.end
    return {
      ...choice(ctx, item),
      risks: flags,
      ...(waiting?.length && { waiting }),
      late: item.stage !== 'done' && today > deadline,
    }
  })
  // Include visible derived state as incidents, checks and UTC date changes need not revise the requirement.
  const workload = team.summary
  const snapshot = digest(JSON.stringify({ id, version: plan.version, today, rows, workload }))
  const targets = openPlans(ctx)
    .filter((t) => t.id !== id)
    .map((t) => summary(ctx, t))
  return { team, report: { today, plan: summary(ctx, plan), rows, targets, snapshot, workload } }
}
