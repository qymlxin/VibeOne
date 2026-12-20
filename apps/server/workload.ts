import {
  canTake,
  taskRoles,
  type Member,
  type Requirement,
  type Task,
} from '../../packages/contracts/model.ts'
import type { Iteration } from '../../packages/contracts/iterations.ts'
import {
  excess,
  type WorkloadCounts,
  type WorkloadMember,
  type WorkloadSummary,
  type WorkloadArchive,
  type CapacityChange,
  type WorkState,
} from '../../packages/contracts/workload.ts'
import type { Context } from './context.ts'
import { digest } from './config.ts'
import { conflict, requireThat } from './errors.ts'

type OpenPlan = Extract<Iteration, { status: 'open' }>
export type TeamWork = Pick<WorkloadArchive, 'entries' | 'members'> & { summary: WorkloadSummary }

// One indexed lookup per selected requirement. Do not walk project run history.
export function activeWork({ store, project }: Context, ids: string[]) {
  const locked = new Set<string>()
  if (!ids.length) return locked
  const rows = store.db
    .prepare(
      `SELECT r.requirement FROM json_each(?) i CROSS JOIN records r INDEXED BY single_attempt
 WHERE r.project=? AND r.kind='run' AND r.requirement=i.value AND r.status IN ('queued','running','cancelling')`,
    )
    .all(JSON.stringify(ids), project.id)
  for (const row of rows) locked.add(String(row.requirement))
  return locked
}
export function taskEligible(member: Member | undefined) {
  return !!member && taskRoles.some((role) => canTake(member, role))
}
function finishedTasks(item: Requirement) {
  return new Set(item.tasks.filter((task) => task.status === 'done').map((task) => task.id))
}

function progress(
  item: Requirement,
  task: Task,
  member: Member | undefined,
  locked: boolean,
  done: Set<string>,
) {
  const handover = !member || !canTake(member, task.role)
  const firstPending = task.dependencies.find((id) => !done.has(id))
  const state: WorkState =
    task.status === 'doing'
      ? 'doing'
      : item.stage !== 'development'
        ? 'planned'
        : firstPending
          ? 'waiting'
          : locked || handover
            ? 'held'
            : 'ready'
  return { state, locked, handover, ...(firstPending && { firstPending }) }
}

export function personalWork(item: Requirement, member: Member, locked: boolean) {
  const done = finishedTasks(item)
  let ready = 0,
    doing = 0,
    open = 0
  for (const task of item.tasks) {
    if (task.owner !== member.id || task.status === 'done') continue
    open++
    const { state } = progress(item, task, member, locked, done)
    if (state === 'ready') ready++
    if (state === 'doing') doing++
  }
  return { owner: item.owner === member.id, open, ready, ...(doing && { doing }) }
}

function empty(): WorkloadCounts {
  return { open: 0, doing: 0, ready: 0, planned: 0, waiting: 0, held: 0, handover: 0 }
}
export function memberRow(id: string, member?: Member): WorkloadMember {
  return { ...empty(), id, name: member?.name ?? id, eligible: taskEligible(member) }
}

// Archive only the task references needed by the planner. Keep titles of
// requirements and names of members in their existing single snapshot rows.
export function workload(ctx: Context, plan: OpenPlan, items: Requirement[]): TeamWork {
  const active = activeWork(ctx, plan.items)
  const people = new Map(ctx.project.members.map((m) => [m.id, m]))
  const selected = new Map<string, WorkloadMember>()
  const entries: TeamWork['entries'] = []
  const counts = empty()
  let unsplit = 0
  function person(id: string) {
    let row = selected.get(id)
    if (!row) {
      row = memberRow(id, people.get(id))
      selected.set(id, row)
    }
    return row
  }
  for (const rule of plan.limits ?? []) person(rule.owner).limit = rule.limit
  for (const item of items) {
    if (item.stage === 'done' || item.status === 'withdrawn') continue
    if (!item.tasks.length) {
      entries.push({ requirement: item.id })
      unsplit++
      continue
    }
    const done = finishedTasks(item)
    const lock = active.has(item.id)
    for (const task of item.tasks) {
      if (task.status === 'done') continue
      const { id, title, role, owner } = task
      const detail = progress(item, task, people.get(owner), lock, done)
      const row = person(owner)
      for (const total of [counts, row]) {
        total.open++
        total[detail.state]++
        if (detail.handover) total.handover++
      }
      entries.push({ requirement: item.id, task: { id, title, role, owner, ...detail } })
    }
  }
  const members = Array.from(selected.values())
  const revisions = items.map((item) => [item.id, item.version])
  const stamp = digest(JSON.stringify([plan.id, plan.version, revisions, members, entries]))
  const summary = {
    ...counts,
    stamp,
    unsplit,
    people: members.length,
    over: members.filter((m) => excess(m) > 0).length,
  }
  return { members, entries, summary }
}

export function currentWorkload(ctx: Context, plan: OpenPlan) {
  const items = plan.items.map((id) => ctx.store.get(ctx.project.id, 'requirement', id))
  return { items, team: workload(ctx, plan, items) }
}

// The iteration command already holds the transaction and validates both
// product access and the current open iteration revision.
export function changeCapacity(ctx: Context, plan: OpenPlan, c: CapacityChange) {
  const { project, store, member } = ctx
  const limits = plan.limits ?? []
  const old = limits.find((entry) => entry.owner === c.owner)?.limit
  if (c.limit !== null)
    requireThat(
      taskEligible(project.members.find((m) => m.id === c.owner)),
      '请选择项目内可承担任务的成员',
    )
  const { team } = currentWorkload(ctx, plan)
  if (team.summary.stamp !== c.stamp) conflict('团队分工已变化，请重新核对')
  requireThat((old ?? null) !== c.limit, '任务数参考上限没有变化')
  const next = limits.filter((entry) => entry.owner !== c.owner)
  if (c.limit !== null) next.push({ owner: c.owner, limit: c.limit })
  const saved = store.save(project.id, 'iteration', { ...plan, limits: next })
  store.event(project.id, member, {
    type: c.type,
    subject: plan.id,
    note:
      plan.name +
      ' · ' +
      c.owner +
      ' · ' +
      (old ?? '未设置') +
      ' → ' +
      (c.limit ?? '未设置') +
      ' · ' +
      c.reason,
  })
  return { id: saved.id, version: saved.version }
}
