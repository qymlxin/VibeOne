import {
  clarifyingMax,
  unresolved,
  type Clarification,
} from '../../packages/contracts/clarifications.ts'
import { actor, type Context } from './context.ts'
import { requireThat } from './errors.ts'

const normalize = (question: string) =>
  question.normalize('NFKC').replace(/\s+/gu, ' ').trim().toLowerCase()
export function retainedQuestions(
  ctx: Context,
  revision: number,
  existing: Clarification[] | undefined,
  add?: string[],
) {
  if (!add?.length) return existing
  const prior = existing ?? []
  requireThat(prior.length + add.length <= clarifyingMax, '每项需求最多保留 15 条澄清问题')
  const seen = new Set(prior.map((q) => normalize(q.question)))
  const rows = [...prior]
  for (const question of add) {
    const key = normalize(question)
    requireThat(key && !seen.has(key), '问题已存在或内容为空，请核对后重试')
    seen.add(key)
    rows.push({
      id: 'Q-' + (rows.length + 1),
      question,
      actor: actor(ctx.member),
      at: ctx.store.now(),
      revision,
      decisions: [],
    })
  }
  return rows
}

export function clarificationContext(items: Clarification[] = []) {
  const relevant = items.map((q) => {
    const latest = q.decisions.at(-1)
    if (!latest || unresolved(q)) return { question: q.question, status: 'open' }
    return { question: q.question, status: latest.outcome, note: latest.note }
  })
  const revision = Math.max(0, ...items.map((q) => q.decisions.at(-1)?.revision ?? q.revision))
  return { revision, items: relevant.length ? relevant : undefined }
}
