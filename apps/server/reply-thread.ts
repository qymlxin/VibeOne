import type { Intake } from '../../packages/contracts/model.ts'
import type { SourceReply } from '../../packages/contracts/source-replies.ts'
import { digest, type Project } from './config.ts'
import { intakeId, type Incoming } from './intake.ts'
import { requireThat } from './errors.ts'
import type { Store } from './store.ts'

export type IncomingReply = Pick<
  SourceReply,
  'authorId' | 'author' | 'externalId' | 'postedAt' | 'text'
> & {
  provider: 'github'
  repositoryId: number
  originId: string
  objectId: string
}
function repository(project: Project) {
  const link = project.github
  if (!link?.replies) return
  return digest(
    JSON.stringify([
      project.id,
      'github',
      link.repository.toLowerCase(),
      link.replies.repositoryId,
    ]),
  )
}

// An original is bound once, at verified intake. Reopening never takes over old messages.
export function rememberThread(store: Store, project: Project, entry: Incoming, id: string) {
  if (entry.source !== 'github') return
  const authority = repository(project)
  const ticket = entry.ticket
  if (!authority || !ticket || ticket.repositoryId !== project.github?.replies?.repositoryId) return
  store.insert(
    project.id,
    'replyThread',
    { provider: 'github', objectId: ticket.objectId, authority },
    id,
  )
}

export function currentThread(store: Store, project: Project, source: Intake, authorId: string) {
  const thread = store.find(project.id, 'replyThread', source.id)
  if (
    !thread ||
    thread.provider !== source.source ||
    source.imported ||
    source.state === 'dismissed'
  )
    return
  const link = project.github
  if (
    thread.provider === 'github' &&
    link?.replies &&
    thread.authority === repository(project) &&
    link.replies.authors.includes(Number(authorId)) &&
    link.replies.serviceId !== Number(authorId)
  )
    return thread
}

export function receiveReply(store: Store, project: Project, input: IncomingReply) {
  const p = project.id
  if (input.repositoryId !== project.github?.replies?.repositoryId) return
  const sourceId = intakeId(p, input.provider, input.originId)
  const source = store.find(p, 'intake', sourceId)
  if (!source || source.externalId !== input.originId) return
  const thread = currentThread(store, project, source, input.authorId)
  if (!thread || thread.objectId !== input.objectId) return
  const id = digest(JSON.stringify([p, input.provider, input.repositoryId, input.externalId]))
  const previous = store.find(p, 'sourceReply', id)
  if (previous) {
    requireThat(previous.resource === sourceId, '回复标识与原工单不一致', 409)
    return { id, duplicate: true }
  }
  const { provider, authorId, author, postedAt, externalId, text } = input
  store.insert(
    p,
    'sourceReply',
    {
      resource: sourceId,
      provider,
      authorId,
      author,
      postedAt,
      externalId,
      text,
      status: 'pending',
    },
    id,
  )
  store.event(
    p,
    { id: 'channel-' + provider, name: provider },
    {
      type: 'reply.received',
      subject: id,
      note: provider,
    },
  )
  return { id, duplicate: false }
}
