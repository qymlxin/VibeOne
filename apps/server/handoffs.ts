import { randomUUID } from 'node:crypto'
import {
  canEditCode,
  stageRoles,
  type Member,
  type Requirement,
  type Run,
  type Sequence,
  type Track,
} from '../../packages/contracts/model.ts'
import { requireNotWithdrawn } from './context.ts'
import { authorize } from './config.ts'
import { requireThat } from './errors.ts'
import { ready, taskById } from './work.ts'
import type { Store } from './store.ts'

// Step roles come only from the server. An SDK cannot append work or change its permissions.
export function sequenceFor(
  member: Member,
  item: Requirement,
  track: Track,
  taskId?: string,
): Sequence {
  const base = { id: randomUUID(), track, previous: [] }
  if (track === 'implementation') {
    authorize(member, 'developer')
    requireThat(item.stage === 'development' && taskId, '仅开发阶段可对指定任务发起开发与自检')
    const task = taskById(item, taskId)
    requireThat(canEditCode(task.role) && task.status !== 'done', '需要未完成的编码任务')
    ready(item, task)
    return { ...base, roles: [task.role, 'reviewer', 'qa'] }
  }
  requireThat(!taskId, '此流程不需要指定开发任务')
  if (track === 'proposal') {
    authorize(member, 'developer', 'product')
    requireThat(item.stage === 'design', '方案共创仅限设计阶段')
    return { ...base, roles: ['designer', 'architect', 'planner'] }
  }
  authorize(member, 'developer', 'reviewer')
  requireThat(
    ['review', 'codeReview', 'acceptance'].includes(item.stage),
    '交叉复核仅限评审与验收阶段',
  )
  return { ...base, roles: ['reviewer', 'qa'] }
}

export function validateAssignment(
  member: Member,
  item: Requirement,
  run: Pick<Run, 'revision' | 'role' | 'taskId' | 'sequence'>,
) {
  requireNotWithdrawn(item)
  requireThat(item.version === run.revision, '需求版本已变化，请再次核对', 409)
  const { sequence, role, taskId } = run
  if (sequence) {
    const valid = sequenceFor(member, item, sequence.track, taskId)
    requireThat(
      valid.roles.join() === sequence.roles.join() &&
        valid.roles[sequence.previous.length] === role,
      '协作顺序与当前项目不匹配',
      409,
    )
    return
  }
  requireThat(stageRoles[item.stage].includes(role), '当前阶段不支持此角色')
  if (canEditCode(role)) {
    authorize(member, 'developer')
    requireThat(taskId, '请选择待处理的开发任务')
  } else if (role === 'sre') authorize(member, 'operator')
  else if (role === 'reviewer' || role === 'qa') authorize(member, 'developer', 'reviewer')
  else authorize(member, 'product', 'developer')
  if (taskId) {
    const task = taskById(item, taskId)
    requireThat(
      item.stage === 'development' && task.role === role && task.status !== 'done',
      '请选择职责匹配的未完成开发任务',
    )
    ready(item, task)
  }
  if (role === 'planner') requireThat(item.designs.length, '需先保存设计方案')
}

export function priorResults(
  store: Store,
  p: string,
  run: Pick<Run, 'requirement' | 'sequence' | 'revision' | 'engine'>,
) {
  const { sequence } = run
  if (!sequence) return
  return sequence.previous.map((id, i) => {
    const step = store.get(p, 'run', id)
    requireThat(
      step.requirement === run.requirement &&
        step.engine === run.engine &&
        step.revision === run.revision &&
        step.sequence?.id === sequence.id &&
        step.role === sequence.roles[i] &&
        step.status === 'succeeded' &&
        step.result,
      '交接记录已失效',
      409,
    )
    const { design, summary } = step.result
    return { role: step.role, summary: summary.slice(0, 2400), design }
  })
}
