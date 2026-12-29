import { openQuestions, type Clarification } from '../../packages/contracts/clarifications.ts'
import {
  feishuQuestionMenu,
  feishuQuestionQuery,
  questionTemplate,
  questionId,
  type QuestionTemplate,
  type QuestionChoice,
  type QuestionMenu,
} from '../../packages/contracts/feishu-questions.ts'
import type { Action, ReplyAddress } from '../../packages/contracts/feedback.ts'
import type { Intake, Requirement } from '../../packages/contracts/model.ts'
import { authorize, digest } from './config.ts'
import { hasActiveRun, type Context } from './context.ts'
import { conflict } from './errors.ts'
import { feishuMessageId } from './feishu-receipt.ts'
import { availability } from './feedback-state.ts'
import { currentThread } from './reply-thread.ts'
import { replyAddress, destination } from './return-address.ts'

const publicText: Record<QuestionTemplate, [string, string]> = {
  scope: ['业务范围', '本次需要覆盖哪些业务场景？哪些暂时不处理？'],
  access: ['权限范围', '哪些角色可以使用？各自可以查看或修改哪些数据？'],
  time: ['时间口径', '按哪个时间点和时区统计？跨日或跨月的记录如何归属？'],
  format: ['数据格式', '需要哪些字段、格式和精度？请用虚构数据举例。'],
  errors: ['异常处理', '数据缺失、重复或操作失败时，期望如何处理？'],
  criteria: ['验收结果', '完成操作后应该看到什么结果？请用虚构数据举例。'],
}

// Require both independent grants on the exact linked original.
export function questionGrant(
  ctx: Pick<Context, 'store' | 'project'>,
  item: Requirement,
  entry: Intake,
  route: ReplyAddress,
) {
  if (
    route.provider !== 'feishu' ||
    entry.source !== 'feishu' ||
    entry.origin !== route.address ||
    entry.state !== 'linked' ||
    entry.requirement !== item.id ||
    item.status === 'withdrawn' ||
    item.stage !== 'definition' ||
    !feishuMessageId.safeParse(entry.externalId).success ||
    hasActiveRun(ctx, item.id)
  )
    return
  return currentThread(ctx.store, ctx.project, entry, entry.author)?.authority
}
function questionSource(ctx: Context, item: Requirement, source: string) {
  const { store, project } = ctx
  const entry = store.get(project.id, 'intake', source)
  const route = replyAddress(store, project, entry)
  const inbound = route && questionGrant(ctx, item, entry, route)
  if (!route || !inbound) conflict('来源、回告权限或需求状态已变化，请刷新后核对。')
  return { entry, route, inbound, target: destination(project, route) }
}
export function questionRound(q: Clarification) {
  return q.decisions.at(-1)?.revision ?? q.revision
}
function prepare(
  ctx: Context,
  item: Requirement,
  scope: ReturnType<typeof questionSource>,
  q: Clarification,
) {
  const { entry, route, inbound, target } = scope
  const { store, project, member } = ctx
  const round = questionRound(q)
  const number = questionId.parse(q.id)
  // A new template or second tab must not bypass an unknown or accepted attempt.
  const id = digest(
    JSON.stringify([project.id, 'feishu-question', item.id, entry.id, number, round]),
  )
  const prior = store.find(project.id, 'feedback', id)
  const state = availability(prior, store.now())
  const options = questionTemplate.options.map((template): QuestionChoice => {
    const [title, body] = publicText[template]
    const message =
      '【VibeOne · ' +
      item.id +
      ' · ' +
      number +
      '】' +
      body +
      '请原发送人直接回复本条，群内请同时 @ 本机器人。请勿发敏感信息。'
    const review = digest(
      JSON.stringify([
        id,
        member.id,
        entry.version,
        item.version,
        route.authority,
        inbound,
        target,
        template,
        message,
        prior?.version ?? 0,
      ]),
    )
    return { questionId: number, template, title, message, review, ...state }
  })
  return { id, round, prior, options }
}

export function questionMenu(ctx: Context, id: string, raw: unknown): QuestionMenu {
  authorize(ctx.member, 'product')
  const { source } = feishuQuestionQuery.parse(raw)
  const item = ctx.store.get(ctx.project.id, 'requirement', id)
  const scope = questionSource(ctx, item, source)
  const questions = openQuestions(item.clarifications).map((q) => ({
    id: q.id,
    question: q.question,
    options: prepare(ctx, item, scope, q).options,
  }))
  return feishuQuestionMenu.parse({ source, questions })
}

export function prepareQuestion(
  ctx: Context,
  item: Requirement,
  input: Extract<Action, { action: 'ask' }>,
) {
  const scope = questionSource(ctx, item, input.source)
  const question = openQuestions(item.clarifications).find((q) => q.id === input.questionId)
  if (!question) conflict('澄清题状态已变化，请刷新后重新确认。')
  const { id, prior, round, options } = prepare(ctx, item, scope, question)
  const option = options.find((o) => o.template === input.template)!
  return {
    id,
    prior,
    option: { ...option, title: question.id + ' · ' + option.title },
    target: scope.target,
    route: scope.route,
    grant: {
      inbound: scope.inbound,
      sourceVersion: scope.entry.version,
      appId: ctx.project.feishu!.appId,
    },
    question: { id: question.id, round, template: option.template, title: option.title },
  }
}
