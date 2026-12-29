import type { Receipt, ReplyRecord } from '../../packages/contracts/feedback.ts'
export function receipt(r: ReplyRecord, now: string): Receipt {
  // A lost process cannot initiate another send. Let a person reconcile a stale attempt.
  const stale = r.status === 'sending' && Date.parse(now) - Date.parse(r.updatedAt) > 60000
  return {
    id: r.id,
    version: r.version,
    at: r.updatedAt,
    actor: r.actor,
    title: r.title,
    target: r.target,
    attempts: r.attempts,
    state: stale ? 'unknown' : r.status,
    reference: r.reference,
    ...(r.question && (r.status === 'accepted' || r.status === 'confirmed')
      ? { direct: !!r.resource && !!r.questionAt }
      : {}),
    reason: stale ? '发送已中断，请在原渠道核对。' : r.reason,
  }
}

export function availability(prior: ReplyRecord | undefined, now: string) {
  const state = prior ? receipt(prior, now).state : undefined
  const canSend = !prior || ((state === 'rejected' || state === 'missing') && prior.attempts < 5)
  return { state, canSend }
}
