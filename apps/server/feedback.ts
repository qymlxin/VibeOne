import { randomUUID } from 'node:crypto'
import { allowed, type Requirement, type Stage } from '../../packages/contracts/model.ts'
import {
  feedbackAction,
  type Receipt,
  type Report,
  type Action,
  type Option,
  type Topic,
} from '../../packages/contracts/feedback.ts'
import { availability, receipt } from './feedback-state.ts'
import { chatReplyId } from './reply-thread.ts'
import { prepareQuestion, questionGrant } from './feishu-questions.ts'
import { authorize, digest } from './config.ts'
import { destination, replyAddress } from './return-address.ts'
import { type Context, requireNotWithdrawn } from './context.ts'
import { conflict, requireThat } from './errors.ts'
import type { PostFeedback, PostResult } from './feedback-post.ts'

const progress: Record<Stage, string> = {
  definition: '已收到您的反馈，正在确认需求。',
  design: '需求已确认，正在进行方案设计。',
  review: '设计方案已提交评审。',
  development: '需求已进入开发阶段。',
  codeReview: '开发改动已提交评审。',
  acceptance: '需求已进入验收阶段。',
  release: '验收已通过，正在准备发布。',
  observation: '已进入发布后的运行验证阶段。',
  done: '需求已完成交付，感谢您的反馈。',
}
const titles: Record<Topic, string> = {
  progress: '进度回告',
  scenario: '补充场景',
  criteria: '补充验收标准',
}
function texts(item: Requirement) {
  const content: Partial<Record<Topic, string>> = { progress: progress[item.stage] }
  if (['definition', 'design'].includes(item.stage)) {
    content.scenario = '请在原渠道补充实际使用场景和遇到的问题，以便确认需求。'
    content.criteria = '请在原渠道补充预期结果和判断需求是否完成的标准。'
  }
  return (Object.keys(content) as Topic[]).map((topic) => ({
    topic,
    title: titles[topic],
    message: '【VibeOne · ' + item.id + '】' + content[topic],
  }))
}
function optionsFor(ctx: Context, item: Requirement, source: string) {
  const { store, member, project } = ctx
  const entry = store.get(project.id, 'intake', source)
  requireThat(
    entry.state === 'linked' && entry.requirement === item.id,
    '请核对关联的需求来源。',
    409,
  )
  const route = replyAddress(store, project, entry)
  if (!route) return
  const target = destination(project, route)
  const options = texts(item).map((text) => {
    const id = digest(JSON.stringify([project.id, item.id, route.provider, target, text.message]))
    const prior = store.find(project.id, 'feedback', id)
    const { state, canSend } = availability(prior, store.now())
    const review = digest(
      JSON.stringify([
        id,
        member.id,
        source,
        entry.version,
        route.authority,
        item.version,
        prior?.version ?? 0,
      ]),
    )
    const option: Option = { ...text, review, state, canSend }
    return { id, option, prior }
  })
  return { target, route, options }
}
export function feedbackDesk(ctx: Context, id: string): Report {
  const { store, member, project } = ctx
  authorize(member, 'product')
  const item = store.get(project.id, 'requirement', id)
  const targets: Report['targets'] = []
  const seen = new Set<string>()
  const sources =
    item.status === 'withdrawn' ? [] : store.list(project.id, 'intake', { requirement: id })
  for (const entry of sources) {
    if (entry.state !== 'linked') continue
    const data = optionsFor(ctx, item, entry.id)
    if (!data || seen.has(data.target)) continue
    seen.add(data.target)
    targets.push({
      source: entry.id,
      target: data.target,
      options: data.options.map((p) => p.option),
      ...(questionGrant(ctx, item, entry, data.route) ? { canAsk: true as const } : {}),
    })
  }
  const all = store
    .list(project.id, 'feedback', { requirement: id })
    .flatMap((r) => [receipt(r, store.now()), ...(r.earlier ?? [])])
    .sort((a, b) => b.at.localeCompare(a.at))
  const history = all.filter((r, i) => i < 40 || r.state === 'unknown' || r.state === 'sending')
  return { targets, history }
}
function reconcileAttempt(
  ctx: Context,
  id: string,
  input: Extract<Action, { action: 'reconcile' }>,
) {
  const { store, member, project } = ctx
  return store.atomic(() => {
    requireNotWithdrawn(store.get(project.id, 'requirement', id))
    const previous = store.get(project.id, 'feedback', input.id, input.version)
    requireThat(
      previous.requirement === id && receipt(previous, store.now()).state === 'unknown',
      '只有结果未确认的反馈需要核对。',
      409,
    )
    const updated = store.save(project.id, 'feedback', {
      ...previous,
      status: input.resolution,
      actor: member.name,
      reference: input.reference,
      reason: undefined,
    })
    store.event(project.id, member, {
      type: 'feedback.reconciled',
      subject: updated.id,
      requirement: id,
      note: input.resolution === 'missing' ? '已核对未发出' : '已核对送达',
    })
    return receipt(updated, store.now())
  })
}
function prepareSend(
  ctx: Context,
  item: Requirement,
  input: Exclude<Action, { action: 'reconcile' }>,
) {
  if (input.action === 'ask') return prepareQuestion(ctx, item, input)
  const prepared = optionsFor(ctx, item, input.source)
  const selected = prepared?.options.find((s) => s.option.topic === input.topic)
  if (!prepared || !selected) conflict('来源或进度已变化，请刷新后重新确认。')
  return {
    ...selected,
    target: prepared.target,
    route: prepared.route,
    grant: undefined,
    question: undefined,
  }
}

export async function performFeedback(
  ctx: Context,
  id: string,
  body: unknown,
  post: PostFeedback,
): Promise<Receipt> {
  const { store, member, project } = ctx
  authorize(member, 'product')
  const input = feedbackAction.parse(body)
  if (input.action === 'reconcile') return reconcileAttempt(ctx, id, input)
  const { attempt, route, version, grant } = store.atomic(() => {
    const item = requireNotWithdrawn(store.get(project.id, 'requirement', id))
    const prepared = prepareSend(ctx, item, input)
    const { option, prior } = prepared
    if (!option.canSend || option.review !== input.review)
      conflict('来源、进度或发送状态已变化，请刷新后重新确认。')
    const values = {
      requirement: id,
      source: input.source,
      ...(prepared.question ? { question: prepared.question } : {}),
      actor: member.name,
      target: prepared.target,
      title: option.title,
      message: option.message,
      resource: undefined,
      questionAt: undefined,
      status: 'sending' as const,
      attempts: (prior?.attempts ?? 0) + 1,
      request: randomUUID(),
      reference: undefined,
      reason: undefined,
    }
    const attempt = prior
      ? store.save(project.id, 'feedback', {
          ...prior,
          ...values,
          earlier: [receipt(prior, store.now()), ...(prior.earlier ?? [])],
        })
      : store.insert(project.id, 'feedback', values, prepared.id)
    store.event(project.id, member, {
      type: 'feedback.started',
      subject: attempt.id,
      requirement: id,
      note: option.title + ' · ' + prepared.route.provider + ' · ' + attempt.attempts,
    })
    return { attempt, route: prepared.route, version: item.version, grant: prepared.grant }
  })
  let result: PostResult
  try {
    result = await post({
      route,
      project,
      message: attempt.message,
      ...(grant ? { question: true as const } : {}),
      request: attempt.request,
      current: () => {
        const person = project.members.find((p) => p.id === member.id)
        const entry = store.get(project.id, 'intake', attempt.source)
        const current = store.get(project.id, 'requirement', id)
        return (
          !!person &&
          allowed(person, 'product') &&
          entry.requirement === id &&
          replyAddress(store, project, entry)?.authority === route.authority &&
          current.status !== 'withdrawn' &&
          current.version === version &&
          (!grant ||
            (entry.version === grant.sourceVersion &&
              questionGrant(ctx, current, entry, route) === grant.inbound)) &&
          store.get(project.id, 'feedback', attempt.id).version === attempt.version
        )
      },
    })
  } catch {
    result = { state: 'unknown', reason: '发送过程被中断，请先核对原渠道。' }
  }
  return store.atomic(() => {
    const direct =
      grant && result.state === 'accepted' && result.postedAt
        ? {
            resource: chatReplyId(project.id, grant.appId, route.address, result.reference),
            questionAt: result.postedAt,
          }
        : undefined
    const updated = store.save(project.id, 'feedback', {
      ...attempt,
      ...direct,
      status: result.state,
      ...(result.state === 'accepted'
        ? { reference: result.reference }
        : { reason: result.reason }),
    })
    store.event(project.id, member, {
      type: 'feedback.' + result.state,
      subject: attempt.id,
      requirement: id,
      note: attempt.title + ' · ' + route.provider,
    })
    return receipt(updated, store.now())
  })
}
