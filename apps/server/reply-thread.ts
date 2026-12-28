import type { Intake } from '../../packages/contracts/model.ts'
import type { SourceReply } from '../../packages/contracts/source-replies.ts'
import { digest, type Project } from './config.ts'
import type { VerifiedGitlabNote } from './gitlab-verify.ts'
import type { GitlabCandidate } from './gitlab-note.ts'
import type { Incoming } from './intake.ts'
import { intakeId } from './intake-id.ts'
import { requireThat } from './errors.ts'
import type { Store } from './store.ts'

export type IncomingReply = Pick<
  SourceReply,
  'authorId' | 'author' | 'externalId' | 'postedAt' | 'text'
> & {
  originId: string
  objectId: string
} & (
    | { provider: 'github'; repositoryId: number }
    | { provider: 'feishu'; appId: string; room: string; parentId?: string }
  )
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

function gitlabAuthority(project: Project) {
  const link = project.gitlab
  if (!link?.replies?.audienceApproved) return
  return digest(JSON.stringify([project.id, 'gitlab', link.projectUrl, link.projectId]))
}
function conversation(project: Project, address: string) {
  const link = project.feishu
  if (!link?.replies?.conversations.includes(address)) return
  return digest(JSON.stringify([project.id, 'feishu', link.appId, address]))
}
export function chatReplyId(project: string, appId: string, room: string, message: string) {
  return digest(JSON.stringify([project, 'feishu', appId, room, message]))
}

// An original is bound once, at verified intake. Reopening never takes over old messages.
export function rememberThread(store: Store, project: Project, entry: Incoming, id: string) {
  if (
    entry.source === 'feishu' &&
    entry.chat?.appId &&
    entry.chat.appId === project.feishu?.appId
  ) {
    const authority = conversation(project, entry.chat.address)
    if (authority)
      store.insert(
        project.id,
        'replyThread',
        { provider: 'feishu', authority, objectId: entry.externalId },
        id,
      )
    return
  }
  if (entry.source === 'gitlab') {
    const authority = gitlabAuthority(project)
    if (authority && entry.ticket && entry.ticket.repositoryId === project.gitlab?.projectId)
      store.insert(
        project.id,
        'replyThread',
        { provider: 'gitlab', objectId: entry.ticket.objectId, authority },
        id,
      )
    return
  }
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
  if (
    thread.provider === 'feishu' &&
    thread.authority === conversation(project, source.origin) &&
    source.externalId === thread.objectId &&
    source.author === authorId
  )
    return thread
  const lab = project.gitlab
  if (
    thread.provider === 'gitlab' &&
    lab?.replies &&
    thread.authority === gitlabAuthority(project)
  ) {
    const policy = lab.replies
    if (
      !policy.authors.includes(Number(authorId)) ||
      policy.readerId === Number(authorId) ||
      policy.serviceId === Number(authorId)
    )
      return
    const base = lab.projectUrl + '/-/issues/'
    if (!source.url?.startsWith(base)) return
    const number = source.url.slice(base.length)
    if (
      /^[1-9]\d*$/.test(number) &&
      source.externalId ===
        JSON.stringify([new URL(lab.projectUrl).origin, lab.projectId, Number(number)])
    )
      return thread
    return
  }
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

// Re-evaluate this after any asynchronous provider check, before committing evidence.
export function replyTarget(
  store: Store,
  project: Project,
  input: IncomingReply | GitlabCandidate,
) {
  const p = project.id
  if (input.provider === 'github' && input.repositoryId !== project.github?.replies?.repositoryId)
    return
  if (
    input.provider === 'gitlab' &&
    (input.projectId !== project.gitlab?.projectId ||
      input.projectUrl !== project.gitlab.projectUrl)
  )
    return
  const sourceId = intakeId(p, input.provider, input.originId)
  const source = store.find(p, 'intake', sourceId)
  if (!source || source.source !== input.provider || source.externalId !== input.originId) return
  if (
    input.provider === 'feishu' &&
    (project.feishu?.appId !== input.appId ||
      source.origin !== input.room ||
      store.find(p, 'intake', intakeId(p, 'feishu', input.externalId)))
  )
    return
  if (
    input.provider === 'gitlab' &&
    source.url !== input.projectUrl + '/-/issues/' + input.issueNumber
  )
    return
  const thread = currentThread(store, project, source, input.authorId)
  if (!thread || thread.objectId !== input.objectId) return
  const id =
    input.provider === 'github'
      ? digest(JSON.stringify([p, input.provider, input.repositoryId, input.externalId]))
      : input.provider === 'gitlab'
        ? digest(
            JSON.stringify([
              p,
              input.provider,
              new URL(input.projectUrl).origin,
              input.projectId,
              input.externalId,
            ]),
          )
        : chatReplyId(p, input.appId, input.room, input.externalId)
  const previous = store.find(p, 'sourceReply', id)
  if (previous) requireThat(previous.resource === sourceId, '回复标识与原消息不一致', 409)
  return { id, sourceId, duplicate: !!previous }
}
export function receiveReply(
  store: Store,
  project: Project,
  input: IncomingReply | VerifiedGitlabNote,
  resolveParent?: (sourceId: string) => string | undefined,
) {
  const target = replyTarget(store, project, input)
  if (!target) return
  const p = project.id
  const { id, sourceId, duplicate } = target
  if (duplicate) return { id, duplicate }
  // Never upgrade an earlier delivery by inspecting the body of a retry.
  const directParent =
    input.provider === 'feishu' && input.parentId ? resolveParent?.(sourceId) : undefined
  const { provider, authorId, author, postedAt, externalId, text } = input
  store.insert(
    p,
    'sourceReply',
    {
      resource: sourceId,
      ...(directParent ? { directParent } : {}),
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
