import { digest, type Project } from './config.ts'
import type { Intake, RecordBase } from '../../packages/contracts/model.ts'
import type { ReplyAddress, FeedbackProvider } from '../../packages/contracts/feedback.ts'
import { wecomConversation } from './wecom-message.ts'
import { rememberThread } from './reply-thread.ts'
import { receive, type Incoming } from './intake.ts'
import type { Store } from './store.ts'

type Details = Omit<ReplyAddress, keyof RecordBase>
export function identity(project: Project, provider: FeedbackProvider) {
  const active = project[provider]
  if (!active?.feedback) return
  // Inbound review permissions are independent from the original verified outbound route.
  const outbound = { ...active }
  if ('replies' in outbound) delete outbound.replies
  return digest(JSON.stringify([project.id, provider, outbound]))
}
function verified(project: Project, entry: Incoming): Details | undefined {
  const provider = entry.source
  switch (provider) {
    case 'github':
    case 'gitlab':
    case 'jira': {
      const authority = identity(project, provider)
      const ticket = entry.ticket
      if (
        !authority ||
        !ticket ||
        !/^[1-9][0-9]{0,19}$/.test(ticket.objectId) ||
        !/^[1-9][0-9]{0,19}$/.test(ticket.number)
      )
        return
      return { provider, authority, address: ticket.number, objectId: ticket.objectId }
    }
    case 'feishu':
    case 'dingtalk': {
      const authority = identity(project, provider)
      const address = entry.chat?.address
      if (!authority || !address || !project[provider]?.feedback?.conversations.includes(address))
        return
      if (
        provider === 'dingtalk' &&
        (!entry.chat?.group || entry.chat.robotCode !== project.dingtalk?.feedback?.robotCode)
      )
        return
      if (provider === 'feishu' && !/^[a-zA-Z0-9_-]{1,180}$/.test(entry.externalId)) return
      return {
        provider,
        authority,
        address,
        ...(provider === 'feishu' ? { objectId: entry.externalId } : {}),
      }
    }
  }
}
// An inbound grouping never grants a reply. A renamed conversation keeps its exact grouping.
function threadKey(project: Project, entry: Incoming) {
  const channel = entry.source
  if (channel === 'wecom') return wecomConversation(project, entry)
  if (channel !== 'feishu' && channel !== 'dingtalk') return
  const link = project[channel]
  const address = entry.chat?.address
  if (!link || !address || !link.conversations.includes(address)) return
  return digest(JSON.stringify([project.id, channel, link.appId, address]))
}
// Only call after a verified webhook or the authenticated application event dispatcher.
export function receiveVerified(store: Store, project: Project, entry: Incoming) {
  const result = receive(store, project.id, entry, undefined, threadKey(project, entry))
  if (!result.duplicate) {
    rememberThread(store, project, entry, result.id)
    const binding = verified(project, entry)
    if (binding) store.insert(project.id, 'replyAddress', binding, result.id)
  }
  return result
}
export function replyAddress(store: Store, project: Project, entry: Intake) {
  if (entry.state !== 'linked' || !entry.requirement) return
  const row = store.find(project.id, 'replyAddress', entry.id)
  if (!row || row.provider !== entry.source || row.authority !== identity(project, row.provider))
    return
  if (row.provider === 'feishu' || row.provider === 'dingtalk') {
    if (!project[row.provider]?.feedback?.conversations.includes(row.address)) return
    if (row.provider === 'feishu' && row.objectId !== entry.externalId) return
  } else {
    if (!row.objectId || !/^[1-9][0-9]{0,19}$/.test(row.address)) return
    if (row.provider === 'github') {
      const repo = project.github!.repository
      if (
        entry.externalId !== repo.toLowerCase() + '#' + row.address ||
        entry.url !== 'https://github.com/' + repo + '/issues/' + row.address
      )
        return
    } else if (row.provider === 'gitlab') {
      const link = project.gitlab!
      if (
        entry.externalId !==
          JSON.stringify([new URL(link.projectUrl).origin, link.projectId, Number(row.address)]) ||
        entry.url !== link.projectUrl + '/-/issues/' + row.address
      )
        return
    } else {
      const link = project.jira!
      if (
        entry.externalId !== JSON.stringify([link.site, link.projectId, row.address]) ||
        entry.url !== link.site + '/browse/' + entry.origin
      )
        return
    }
  }
  return row
}
export function destination(project: Project, row: ReplyAddress) {
  switch (row.provider) {
    case 'github':
      return 'GitHub · ' + project.github!.repository + ' #' + row.address
    case 'gitlab':
      return 'GitLab · ' + project.gitlab!.projectUrl + ' #' + row.address
    case 'jira':
      return 'Jira · ' + project.jira!.site + ' · 工单 ' + row.address
    case 'feishu':
      return '飞书 · ' + row.address + ' · ' + row.objectId
    case 'dingtalk':
      return '钉钉群 · ' + row.address
  }
}
