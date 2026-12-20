import { taskRoles, type Requirement, type Task } from '../../packages/contracts/model.ts'
import {
  canTake,
  coordinator,
  ownershipPageSize,
  ownershipQuery,
  type Handover,
  type OwnershipFilter,
  type OwnershipPage,
  type Position,
} from '../../packages/contracts/ownership.ts'
import { authorize, type Project } from './config.ts'
import {
  type Context,
  existingMember,
  hasActiveRun,
  requireNotWithdrawn,
  update,
} from './context.ts'
import { requireThat } from './errors.ts'

// Derive the role matrix from the same policy as the write path. A member who
// can take every task needs no JSON reads. Only check individual specialist roles.
function filterWork(
  project: Project,
  filter: OwnershipFilter,
): { clause: string; params: Record<string, string> } {
  if (filter.requirement)
    return { clause: 'q.id=:requirement', params: { requirement: filter.requirement } }
  if (filter.member)
    return {
      clause: `(q.owner=:member OR q.id IN (
        SELECT id FROM requirement_people WHERE project=:project AND person=:member AND relation='open'))`,
      params: { member: filter.member },
    }
  const capabilities = Object.fromEntries(
    project.members.filter(coordinator).map((m) => {
      const roles = taskRoles.filter((r) => canTake(m, r))
      return [m.id, roles.length === taskRoles.length ? '*' : roles]
    }),
  )
  return {
    clause: `q.id IN (
      WITH qualified AS MATERIALIZED (SELECT key AS person, value AS roles FROM json_each(:capabilities))
      SELECT id FROM requirement_queue WHERE project=:project AND owner NOT IN (SELECT person FROM qualified)
      UNION ALL
      SELECT a.id FROM requirement_people a LEFT JOIN qualified m ON a.person=m.person
      WHERE a.project=:project AND a.relation='open' AND CASE
        WHEN m.roles IS NULL OR m.roles='[]' THEN 1
        WHEN m.roles='*' THEN 0
        ELSE EXISTS (
          SELECT 1 FROM records r JOIN json_each(r.body,'$.tasks') t
          WHERE r.project=a.project AND r.kind='requirement' AND r.id=a.id
            AND json_extract(t.value,'$.status')<>'done' AND json_extract(t.value,'$.owner')=a.person
            AND json_extract(t.value,'$.role') NOT IN (SELECT value FROM json_each(m.roles))
        ) END)`,
    params: { capabilities: JSON.stringify(capabilities) },
  }
}

function blocked(ctx: Context, item: Requirement): Position['lock'] {
  if (hasActiveRun(ctx, item.id)) return 'run'
  const release = item.releases.at(-1)
  const attempt = release?.attempts.at(-1)
  if (
    release?.state === 'deploying' ||
    release?.state === 'rollingBack' ||
    (attempt && ['pending', 'sending', 'waiting', 'uncertain'].includes(attempt.state))
  )
    return 'dispatch'
}
function taskLock(item: Requirement): Position['lock'] {
  if (item.stage === 'review') return 'review'
  if (item.stage !== 'design' && item.stage !== 'development') return 'stage'
}

export function ownedWork(ctx: Context, raw: unknown): OwnershipPage {
  const { store, project, member } = ctx
  authorize(member, 'product')
  const { offset, ...filter } = ownershipQuery.parse(raw)
  const { clause, params } = filterWork(project, filter)
  const where =
    "FROM requirement_queue q WHERE q.project=:project AND q.status NOT IN ('done','withdrawn') AND " +
    clause
  const args = { project: project.id, ...params }
  const rows = store.db
    .prepare(
      `SELECT q.id,COUNT(*) OVER() AS total ${where}
    ORDER BY q.priority,coalesce(q.due,'9999-99-99'),q.updated DESC,q.ordinal DESC
    LIMIT :size OFFSET :offset`,
    )
    .all({ ...args, size: ownershipPageSize, offset })
  const total = rows[0]
    ? Number(rows[0].total)
    : offset
      ? Number(store.db.prepare('SELECT COUNT(*) n ' + where).get(args)!.n)
      : 0
  const members = new Map(project.members.map((m) => [m.id, m]))
  const names = new Map<string, string | undefined>()
  const lookup = store.db.prepare('SELECT name FROM project_members WHERE project=? AND id=?')
  function localName(id: string) {
    if (!names.has(id)) names.set(id, lookup.get(project.id, id)?.name as string | undefined)
    return names.get(id)
  }
  const items = rows.map((row) => {
    const item = store.get(project.id, 'requirement', String(row.id))
    const { id, title, stage, version } = item
    const lock = blocked(ctx, item)
    const positions: Position[] = []
    function add(from: string, task?: Task) {
      if (filter.member && filter.member !== from) return
      const user = members.get(from)
      const health = !user ? 'missing' : canTake(user, task?.role) ? 'assigned' : 'role'
      if (!filter.requirement && !filter.member && health === 'assigned') return
      positions.push({
        from,
        name: user ? undefined : localName(from),
        health,
        lock: lock ?? (task ? taskLock(item) : undefined),
        task: task && { id: task.id, title: task.title, role: task.role },
      })
    }
    add(item.owner)
    for (const task of item.tasks) if (task.status !== 'done') add(task.owner, task)
    return {
      id,
      title,
      stage,
      version,
      recheck: stage === 'development' && !!project.quality,
      positions,
    }
  })
  return { items, total, offset }
}

// executeCommand owns the transaction and idempotency key. Build every change
// first, then save each requirement exactly once regardless of the number of tasks.
export function handoverWork(ctx: Context, input: Handover) {
  const { member, store, project } = ctx
  authorize(member, 'product')
  const next = existingMember(project, input.owner)
  const changes = new Map<string, { item: Requirement; notes: string[] }>()
  for (const { id, version, taskId, from } of input.assignments) {
    let change = changes.get(id)
    if (!change) {
      const item = store.get(project.id, 'requirement', id, version)
      requireNotWithdrawn(item)
      requireThat(item.stage !== 'done', '已交付需求不可交接', 409)
      requireThat(!blocked(ctx, item), '仍有 AI 执行或发布回执待确认，请核对后交接', 409)
      change = { item, notes: [] }
      changes.set(id, change)
    }
    const { item, notes } = change
    requireThat(item.version === version, '同一需求版本不一致，请刷新清单', 409)
    const task = taskId ? item.tasks.find((t) => t.id === taskId) : undefined
    if (taskId) {
      requireThat(task && task.status !== 'done', '请选择本需求未完成的任务', 409)
      requireThat(!taskLock(item), '当前阶段不允许改派该任务', 409)
    }
    const slot = task ?? item
    requireThat(slot.owner === from, '原负责人已变化，请刷新清单', 409)
    requireThat(from !== next.id, '请选择其他成员')
    requireThat(canTake(next, task?.role), '接手人缺少所选职责需要的项目权限')
    slot.owner = next.id
    notes.push((taskId ?? '需求') + ' ' + from)
  }
  const results = Array.from(changes.values(), ({ item, notes }) =>
    update(ctx, item, input.type, notes.join('、') + ' → ' + next.id + ' · ' + input.reason),
  )
  return results[0]!
}
