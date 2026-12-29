import type { Promotion, Release, Requirement } from '../../packages/contracts/model.ts'
import { digest, type Project, type Target } from './config.ts'
import { requireThat } from './errors.ts'

export function targetRevision(project: Project, target: Target) {
  return digest(
    JSON.stringify([target, target.checks.map((id) => project.resources.find((r) => r.id === id))]),
  )
}
function pathRevision(project: Project) {
  const path = project.promotionPath
  if (!path) return
  return digest(
    JSON.stringify([
      project.quality,
      path.map((id) => {
        const target = project.environments.find((t) => t.id === id)
        return target ? targetRevision(project, target) : null
      }),
    ]),
  )
}
export function pathMatches(project: Project, plan: Release) {
  return plan.promotion?.revision === pathRevision(project)
}
const changed = '发布路径、环境或构建策略已变更，请联系管理员核对'
export function requirePath(project: Project, plan: Release) {
  requireThat(pathMatches(project, plan), changed, 409)
}
// A rework or rollback unbinds the build. Its replacement starts at step zero,
// even if the new build references identical artifact bytes.
function progress(item: Requirement) {
  const last = item.releases.at(-1)
  if (!item.build || last?.build?.id !== item.build.id || !last.promotion) return
  const { path, index, revision, from } = last.promotion
  const passed = last.state === 'promoted'
  return { path, index: passed ? index + 1 : index, revision, from: passed ? last.id : from }
}
export function planPromotion(
  project: Project,
  item: Requirement,
  environment: string,
): Promotion | undefined {
  const prior = progress(item)
  if (prior) requireThat(prior.revision === pathRevision(project), changed, 409)
  if (!project.promotionPath) return
  const step = prior ?? {
    path: [...project.promotionPath],
    index: 0,
    revision: pathRevision(project)!,
  }
  requireThat(
    step.path[step.index] === environment,
    '只能依次发布到指定环境，请先完成当前环境验证',
    409,
  )
  return step
}

export function promotionView(project: Project, item: Requirement) {
  if (!['release', 'observation', 'done'].includes(item.stage)) return
  const frozen = item.stage === 'done'
  const last = item.releases.at(-1)
  const prior = progress(item)
  const path = prior?.path ?? (!frozen ? project.promotionPath : undefined)
  if (!path) return
  const active = last && ['requested', 'approved', 'deploying', 'observing'].includes(last.state)
  return {
    path,
    index: prior?.index ?? 0,
    changed: !frozen && !!last && (!!prior || !!active) && !pathMatches(project, last),
  }
}
