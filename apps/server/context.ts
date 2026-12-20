import {
  coordinator,
  type Member,
  type Actor,
  type Requirement,
  type Permission,
} from '../../packages/contracts/model.ts'
import { authorize, type Project } from './config.ts'
import type { Store } from './store.ts'
import { requireThat } from './errors.ts'

export interface Context {
  store: Store
  project: Project
  member: Member
}
export const actor = ({ id, name }: Actor): Actor => ({ id, name })

export function existingMember(project: Project, id: string) {
  const member = project.members.find((m) => m.id === id)
  requireThat(member, '请选择项目内成员')
  return member
}
export function requireCoordinator(project: Project, id: string) {
  requireThat(coordinator(existingMember(project, id)), '请选择有项目工作权限的负责人')
}
export function requireNotWithdrawn(item: Requirement) {
  requireThat(item.status !== 'withdrawn', '需求已撤回，请先恢复再操作', 409)
  return item
}
export function loadRequirement(
  ctx: Context,
  ref: { id: string; version?: number },
  ...roles: Permission[]
) {
  authorize(ctx.member, ...roles)
  return requireNotWithdrawn(ctx.store.get(ctx.project.id, 'requirement', ref.id, ref.version))
}
export function hasActiveRun(ctx: Pick<Context, 'project' | 'store'>, id: string) {
  const row = ctx.store.db
    .prepare(
      "SELECT 1 FROM records WHERE project=? AND kind='run' AND requirement=? AND status IN ('running','queued','cancelling')",
    )
    .get(ctx.project.id, id)
  return !!row
}
export function noActiveRun(ctx: Pick<Context, 'project' | 'store'>, id: string) {
  requireThat(!hasActiveRun(ctx, id), '仍有 AI 执行在进行，结束或取消后再操作', 409)
}
export function update(
  ctx: Context,
  item: Requirement,
  type: string,
  note: string,
  by: Actor = ctx.member,
) {
  const { store, project } = ctx
  const saved = store.save(project.id, 'requirement', item)
  store.event(project.id, by, { type, subject: item.id, requirement: item.id, note })
  return { id: item.id, version: saved.version, requirement: item.id }
}
