import type { Actor, Intake, Requirement, channelSources } from '../../packages/contracts/model.ts'
import type { Applied, IntakeCommand } from '../../packages/contracts/commands.ts'
import { adoptDraft, discardDraft } from './draft-receipts.ts'
import { retainedQuestions } from './clarifications.ts'
import { authorize, channelActor } from './config.ts'
import { intakeId } from './intake-id.ts'
import { adoptReply, dismissReply } from './reply-decisions.ts'
import {
  actor,
  type Context,
  requireCoordinator,
  requireNotWithdrawn,
  loadRequirement,
  update,
} from './context.ts'
import { conflict, requireThat } from './errors.ts'
import type { Store } from './store.ts'
import { randomUUID } from 'node:crypto'

export interface Incoming {
  wecom?: Intake['wecom']
  ticket?: { number: string; objectId: string; repositoryId?: number }
  chat?: { address: string; appId?: string; group?: boolean; robotCode?: string }
  source: (typeof channelSources)[number]
  externalId: string
  author: string
  origin: string
  text: string
  url?: string
}

export function receive(
  store: Store,
  project: string,
  source: Incoming,
  by: Actor = { id: channelActor(source.source), name: source.source },
  conversation?: string,
) {
  if (source.source === 'wecom')
    requireThat(source.wecom && conversation, '请核对企业微信收件权限。', 403)
  const id = intakeId(project, source.source, source.externalId)
  const previous = store.find(project, 'intake', id)
  if (previous) return { id, duplicate: true }
  requireThat(
    source.text.trim().length > 0 && source.text.length <= 24000 && source.externalId.length <= 500,
    '收件内容或编号长度不符合限制',
  )
  const entry = store.insert(
    project,
    'intake',
    {
      source: source.source,
      ...(conversation ? { conversation } : {}),
      ...(source.source === 'wecom' ? { wecom: source.wecom } : {}),
      externalId: source.externalId,
      text: source.text,
      ...(source.url ? { url: source.url } : {}),
      author: source.author.slice(0, 180),
      origin: source.origin.slice(0, 180),
      state: 'pending',
    },
    id,
  )
  store.event(project, by, {
    type: 'intake.received',
    subject: entry.id,
    note: entry.source + ' · ' + entry.origin,
  })
  return { id, duplicate: false }
}
export function pending(
  store: Store,
  project: string,
  ids: string[],
  state: Intake['state'] = 'pending',
) {
  return ids.map((id) => {
    const item = store.get(project, 'intake', id)
    if (item.state !== state) conflict('部分收件已经处理，请刷新后重选')
    return item
  })
}
export function triage(ctx: Context, command: IntakeCommand): Applied {
  const { store, member, project } = ctx
  const p = project.id
  if (command.type === 'intake.add') {
    authorize(member, 'product', 'developer', 'reviewer', 'operator')
    return {
      id: receive(
        store,
        p,
        {
          source: 'manual',
          externalId: randomUUID(),
          text: command.text,
          author: command.author ?? member.name,
          origin: command.origin ?? '手动录入',
        },
        member,
      ).id,
    }
  }
  authorize(member, 'product')
  if (command.type === 'intake.dismissReply') return dismissReply(ctx, command, command.reason)
  if (command.type === 'intake.discardDraft') return discardDraft(ctx, command)
  const selection = pending(
    store,
    p,
    command.items,
    command.type === 'intake.restore' ? 'dismissed' : 'pending',
  )
  if (command.type === 'intake.dismiss' || command.type === 'intake.restore') {
    for (const entry of selection) {
      const reason = command.type === 'intake.dismiss' ? command.reason : undefined
      store.save(p, 'intake', { ...entry, state: reason ? 'dismissed' : 'pending', reason })
      store.event(p, member, { type: command.type, subject: entry.id, note: reason ?? '重新分拣' })
    }
    return { id: selection[0]!.id }
  }
  const requirement =
    command.type === 'intake.link' ? loadRequirement(ctx, command, 'product') : undefined
  if (requirement)
    requireThat(requirement.stage !== 'done', '已交付需求不能追加来源，请新建跟进需求')
  const id = requirement?.id ?? store.nextId(p)
  let follows: Requirement['follows']
  if (command.type === 'requirement.create') {
    requireCoordinator(project, command.value.owner)
    if (command.follows) {
      const origin = store.get(p, 'requirement', command.follows.id, command.follows.version)
      requireNotWithdrawn(origin)
      requireThat(origin.stage !== 'definition', '原需求还未确认，可先补充原范围', 409)
      const { reply, ...relation } = command.follows
      follows = relation
      if (reply) {
        requireThat(
          !selection.length && !command.draft,
          '回复跟进须单独确认，不可附带草稿或其他收件。',
        )
        follows.reply = adoptReply(ctx, origin, reply, {
          outcome: 'followed',
          requirement: id,
          note: relation.reason,
        })
      }
    }
  }
  if (command.type === 'requirement.create' && command.draft)
    adoptDraft(ctx, command.draft, selection, id)
  for (const entry of selection) {
    store.save(p, 'intake', { ...entry, state: 'linked', requirement: id })
    store.event(p, member, {
      type: 'intake.linked',
      subject: entry.id,
      requirement: id,
      note: entry.imported
        ? entry.imported.batch + ' · CSV 第 ' + entry.imported.line + ' 行'
        : entry.source + ' · ' + entry.origin,
    })
  }
  if (command.type === 'requirement.create') {
    const item = store.insert(
      p,
      'requirement',
      {
        ...command.value,
        follows,
        clarifications: retainedQuestions(ctx, 1, undefined, command.questions),
        createdBy: actor(member),
        stage: 'definition',
        tasks: [],
        taskSequence: 0,
        decisions: [],
        designs: [],
        releases: [],
      },
      id,
    )
    store.event(p, member, { type: command.type, subject: id, requirement: id, note: item.title })
    if (command.follows) {
      const { id: origin, version, reason } = command.follows
      store.event(p, member, {
        type: 'requirement.followed',
        subject: id,
        requirement: origin,
        note: id + ' · ' + reason,
      })
      store.event(p, member, {
        type: 'requirement.origin',
        subject: origin,
        requirement: id,
        note: origin + ' v' + version + ' · ' + reason,
      })
    }
    return { id, version: item.version, requirement: id }
  }
  return update(ctx, requirement!, 'requirement.sources', '新增来源 ' + selection.length)
}
