import { allowed, type Requirement } from '../../packages/contracts/model.ts'
import { hasDispatch } from './dispatch-history.ts'
import type { DependencyCommand } from '../../packages/contracts/commands.ts'
import { maxDependencyGroup, maxDependencyLinks } from '../../packages/contracts/dependencies.ts'
import { authorize } from './config.ts'
import { actor, requireNotWithdrawn, type Context } from './context.ts'
import { conflict, requireThat } from './errors.ts'
import { lastDependencyChange, pendingDependencies, pendingDownstream } from './dependency-index.ts'

// An existing deployment must remain operable even after returning to development.
export function canEditDependencies(ctx: Context, item: Requirement) {
  return (
    allowed(ctx.member, 'product') &&
    item.status !== 'withdrawn' &&
    item.stage !== 'done' &&
    item.stage !== 'observation' &&
    item.releases.every((plan) => plan.state === 'rejected') &&
    !hasDispatch(ctx, item)
  )
}

export function dependencyRevision({ project, store }: Context, id: string) {
  const latest = store.db.prepare(lastDependencyChange).get(project.id, id)
  return Number(latest?.seq ?? 0)
}

// UNION visits each key once even in diamonds. The undirected walk bounds the
// combined component. Only the directed walk can prove a cycle.
const graphCheck = `
 WITH RECURSIVE pending AS NOT MATERIALIZED (${pendingDependencies}),
 reverse_edges AS NOT MATERIALIZED (${pendingDownstream}),
 connected(id) AS (
   VALUES(:downstream),(:upstream)
   UNION SELECT p.upstream FROM connected n CROSS JOIN pending p WHERE p.downstream=n.id
   UNION SELECT p.downstream FROM connected n CROSS JOIN reverse_edges p WHERE p.upstream=n.id
   LIMIT :limit
 ),
 ancestors(id) AS (
   VALUES(:upstream)
   UNION SELECT p.upstream FROM ancestors n CROSS JOIN pending p WHERE p.downstream=n.id
   LIMIT :limit
 )
 SELECT EXISTS(SELECT 1 FROM pending WHERE downstream=:downstream AND upstream=:upstream) AS duplicate,
   (SELECT count(*) FROM pending WHERE downstream=:downstream) AS waiting,
   (SELECT count(*) FROM reverse_edges WHERE upstream=:upstream) AS blocking,
   (SELECT count(*) FROM connected) AS size,
   EXISTS(SELECT 1 FROM ancestors WHERE id=:downstream) AS cyclic`

function checkGraph(ctx: Context, downstream: string, upstream: string) {
  const row = ctx.store.db
    .prepare(graphCheck)
    .get({ project: ctx.project.id, downstream, upstream, limit: maxDependencyGroup + 1 })!
  if (row.duplicate) conflict('这条前置依赖已存在，请重新核对')
  if (row.cyclic) conflict('会产生循环依赖，请选择其他前置')
  if (Number(row.waiting) >= maxDependencyLinks)
    conflict('已达 ' + maxDependencyLinks + ' 条前置上限')
  if (Number(row.blocking) >= maxDependencyLinks)
    conflict('对方已达 ' + maxDependencyLinks + ' 条下游上限')
  if (Number(row.size) > maxDependencyGroup)
    conflict('相连的需求不能超过 ' + maxDependencyGroup + ' 条')
}

export function assertPrerequisitesDelivered({ project, store }: Context, id: string) {
  const row = store.db
    .prepare(
      'SELECT upstream FROM (' +
        pendingDependencies +
        ') WHERE downstream=:id ORDER BY upstream LIMIT 1',
    )
    .get({ project: project.id, id })
  if (row) conflict('请等待前置需求 ' + row.upstream + ' 交付后再提交发布计划')
}

// executeCommand holds the write lock over both endpoint checks, the graph,
// the two timeline events, signed subscriptions and the original receipt.
export function changeDependency(ctx: Context, input: DependencyCommand) {
  const { project, member, store } = ctx
  authorize(member, 'product')
  const p = project.id
  const downstream = requireNotWithdrawn(store.get(p, 'requirement', input.id, input.version))
  requireThat(
    canEditDependencies(ctx, downstream),
    '该需求已有发布计划或下发记录，不能调整前置',
    409,
  )
  const upstream = store.get(p, 'requirement', input.upstream.id, input.upstream.version)
  requireThat(downstream.id !== upstream.id, '需求不能依赖自身')
  requireThat(upstream.stage !== 'done', '前置已交付，请查阅依赖历史', 409)
  if (dependencyRevision(ctx, downstream.id) !== input.revision) conflict('依赖已更新，请重新核对')
  const decision = {
    actor: actor(member),
    reason: input.reason,
    downstreamVersion: downstream.version,
    upstreamVersion: upstream.version,
  }
  let saved
  if (input.type === 'requirement.dependencyAdd') {
    requireNotWithdrawn(upstream)
    checkGraph(ctx, downstream.id, upstream.id)
    saved = store.insert(p, 'dependency', {
      ...decision,
      requirement: downstream.id,
      upstream: upstream.id,
      status: 'linked',
    })
  } else {
    const edge = store.get(p, 'dependency', input.relation.id, input.relation.version)
    requireThat(
      edge.requirement === downstream.id &&
        edge.upstream === upstream.id &&
        edge.status === 'linked',
      '依赖关系已变化，请重新核对',
      409,
    )
    saved = store.save(p, 'dependency', {
      ...edge,
      status: 'removed',
      removed: { ...decision, at: store.now() },
    })
  }
  const note =
    downstream.id +
    ' v' +
    downstream.version +
    ' 依赖 ' +
    upstream.id +
    ' v' +
    upstream.version +
    ' · ' +
    input.reason
  for (const requirement of [downstream.id, upstream.id]) {
    store.event(p, member, { type: input.type, subject: saved.id, requirement, note })
  }
  return { id: saved.id, version: saved.version, requirement: downstream.id }
}
