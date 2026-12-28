import type { Actor, Requirement } from './model.ts'
export type ReviewAction = 'reply' | 'resolve' | 'reopen'
export type Finding = {
  id: string
  stage: 'review' | 'codeReview'
  submittedRevision: number
  designRevision: number
  revision: number
  actor: Actor
  at: string
  anchor: string
  label: string
  note: string
  events: {
    action: ReviewAction
    actor: Actor
    at: string
    revision: number
    submittedRevision: number
    note: string
  }[]
}
export const findingLimit = 24
export const findingHistoryLimit = 16
export const findingOpen = (f: Finding) => f.events.at(-1)?.action !== 'resolve'
export function pendingFindings(item: Requirement) {
  return (item.findings ?? []).filter((f) => f.stage === item.stage && findingOpen(f))
}
export function reviewTargets(item: Requirement) {
  const design = item.designs.at(-1)
  if (
    (item.stage !== 'review' && item.stage !== 'codeReview') ||
    !design ||
    !item.submittedRevision
  )
    return []
  const title = (raw: string) => {
    const line = Array.from(raw.replace(/\s+/g, ' ').trim())
    return line.length > 72 ? line.slice(0, 71).join('') + '…' : line.join('')
  }
  const tasks = item.stage === 'review' ? (design.submittedPlan ?? []) : item.tasks
  const base =
    item.stage === 'review'
      ? [
          { value: 'solution', label: '方案说明' },
          { value: 'validation', label: '验证记录' },
          { value: 'risks', label: '风险与应对' },
          ...(design.screens ?? []).map((s, index) => ({
            value: 'screen:' + index,
            label: '页面 ' + (index + 1) + ' · ' + title(s.title),
          })),
        ]
      : [
          { value: 'change', label: '变更证据' },
          ...(item.build ? [{ value: 'build', label: '构建 · ' + title(item.build.name) }] : []),
        ]
  return [
    ...base,
    ...tasks.map((t) => ({
      value: 'task:' + t.id,
      label: '任务 ' + t.id + ' · ' + title(t.title),
    })),
    ...item.criteria.map((s, index) => ({
      value: 'criterion:' + index,
      label: '验收标准 ' + (index + 1) + ' · ' + title(s),
    })),
  ]
}
