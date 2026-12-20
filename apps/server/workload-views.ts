import { z } from 'zod'
import { id } from '../../packages/contracts/commands.ts'
import type { Requirement } from '../../packages/contracts/model.ts'
import {
  excess,
  memberFilters,
  taskFilters,
  workloadPageSize,
  type WorkloadQuery,
  type WorkloadPage,
} from '../../packages/contracts/workload.ts'
import type { Context } from './context.ts'
import { conflict } from './errors.ts'
import { currentWorkload, memberRow, taskEligible, type TeamWork } from './workload.ts'

const search = {
  q: z.string().trim().max(180).default(''),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
}
export const workloadQuery = z
  .discriminatedUnion('view', [
    z.strictObject({
      view: z.literal('members'),
      scope: z.enum(memberFilters).default('assigned'),
      ...search,
    }),
    z.strictObject({
      view: z.literal('tasks'),
      scope: z.enum(taskFilters).default('all'),
      owner: id.optional(),
      ...search,
    }),
  ])
  .refine((q) => q.view !== 'tasks' || !q.owner || q.scope !== 'unsplit')

type Source = {
  open: boolean
  items: Pick<Requirement, 'id' | 'title' | 'stage'>[]
  team: TeamWork
}
function source(ctx: Context, planId: string): Source {
  const { project, store } = ctx
  const plan = store.get(project.id, 'iteration', planId)
  if (plan.status === 'open') return { open: true, ...currentWorkload(ctx, plan) }
  if (!plan.workload) conflict('本期结项时未记录团队分工')
  const { members, entries } = store.get(project.id, 'iterationWorkload', plan.id)
  return { open: false, team: { members, entries, summary: plan.workload }, items: plan.rows }
}

function memberPage(
  ctx: Context,
  { open, team }: Source,
  query: Extract<WorkloadQuery, { view: 'members' }>,
): WorkloadPage {
  const { scope, offset } = query
  const q = query.q.toLowerCase()
  const people = new Map(team.members.map((m) => [m.id, m]))
  // Only the live plan can offer new people from today's membership.
  if (open && scope === 'all') {
    for (const m of ctx.project.members) {
      if (!people.has(m.id) && taskEligible(m)) people.set(m.id, memberRow(m.id, m))
    }
  }
  const rows = Array.from(people.values())
    .filter((m) => {
      if (scope === 'over' && !excess(m)) return false
      if (scope === 'handover' && !m.handover) return false
      return !q || (m.id + ' ' + m.name).toLowerCase().includes(q)
    })
    .sort(
      (a, b) =>
        excess(b) - excess(a) ||
        b.handover - a.handover ||
        b.open - a.open ||
        a.name.localeCompare(b.name, 'zh-CN') ||
        a.id.localeCompare(b.id),
    )
  return {
    view: 'members',
    offset,
    total: rows.length,
    stamp: team.summary.stamp,
    items: rows.slice(offset, offset + workloadPageSize),
  }
}

export function workloadPage(ctx: Context, planId: string, query: WorkloadQuery): WorkloadPage {
  const data = source(ctx, planId)
  if (query.view === 'members') return memberPage(ctx, data, query)
  const { scope, owner, offset } = query
  const q = query.q.toLowerCase()
  const { team } = data
  const sources = new Map(data.items.map((item) => [item.id, item]))
  const names = new Map(team.members.map((m) => [m.id, m.name]))
  // A task ID is unique only within its requirement. Preserve plan and task order.
  const matches = team.entries.filter(({ requirement, task }) => {
    if (task) {
      if (owner && owner !== task.owner) return false
      if (scope !== 'all' && scope !== task.state && !(scope === 'handover' && task.handover))
        return false
    } else if (scope !== 'unsplit') return false
    return (
      !q ||
      [requirement, sources.get(requirement)!.title, task?.id, task?.title]
        .join(' ')
        .toLowerCase()
        .includes(q)
    )
  })
  return {
    view: 'tasks',
    offset,
    total: matches.length,
    stamp: team.summary.stamp,
    items: matches.slice(offset, offset + workloadPageSize).map(({ requirement, task }) => {
      const { title, stage } = sources.get(requirement)!
      return {
        requirement,
        title,
        stage,
        ...(task && { task: { ...task, ownerName: names.get(task.owner) ?? task.owner } }),
      }
    }),
  }
}
