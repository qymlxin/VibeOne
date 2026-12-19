import { createHmac } from 'node:crypto'
import { z } from 'zod'
import type { Incoming } from './intake.ts'
import type { IncomingReply } from './reply-thread.ts'
import { sameToken, type Project } from './config.ts'
import { requireThat } from './errors.ts'

const short = z.string().trim().min(1).max(180)
const content = z.string().trim().min(1).max(24000)
export const eventInput = z.object({
  specversion: z.literal('1.0'),
  type: z.literal('io.vibeone.intake.requested'),
  source: short,
  id: short,
  data: z.strictObject({
    author: short,
    text: content,
    origin: short.optional(),
    url: z
      .url({ protocol: /^https$/ })
      .max(2000)
      .optional(),
  }),
})
export function cloudEvent(body: unknown): Incoming {
  const { id, source, data } = eventInput.parse(body)
  return {
    source: 'cloudevents',
    externalId: JSON.stringify([source, id]),
    origin: data.origin ?? source,
    text: data.text,
    author: data.author,
    url: data.url,
  }
}
const issueRepository = z.object({ full_name: short, id: z.int().positive().optional() })
export const issue = z.object({
  action: z.string(),
  repository: issueRepository,
  issue: z.object({
    number: z.int().positive(),
    pull_request: z.unknown().optional(),
    id: z.int().positive().optional(),
    title: z.string().min(1).max(500),
    body: z.string().max(65536).nullable(),
    user: z.object({ login: short }),
  }),
})
function verifyGithub(raw: Buffer, secret: string, signature: string | undefined) {
  const expected = 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex')
  requireThat(sameToken(signature, expected), 'GitHub 签名无效', 401)
}
function parseGithub(raw: Buffer): unknown {
  try {
    return JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(raw))
  } catch {
    throw new SyntaxError('Invalid JSON')
  }
}

export function github(
  raw: Buffer,
  secret: string,
  signature: string | undefined,
  event: string | undefined,
  repository: string,
  repositoryId?: number,
): Incoming | null {
  verifyGithub(raw, secret, signature)
  if (event === 'ping') return null
  requireThat(event === 'issues', '只接收 GitHub Issues')
  const { action, repository: repo, issue: item } = issue.parse(parseGithub(raw))
  requireThat(
    repo.full_name.toLowerCase() === repository.toLowerCase() &&
      (repositoryId === undefined || repositoryId === repo.id),
    '工单仓库未授权',
    403,
  )
  if (item.pull_request !== undefined || !['opened', 'reopened'].includes(action)) return null
  if (repositoryId !== undefined) requireThat(item.id, '缺少工单数字 ID')
  const text = [item.title, item.body].filter(Boolean).join('\n\n')
  return {
    source: 'github',
    ...(item.id
      ? {
          ticket: { number: String(item.number), objectId: String(item.id), repositoryId: repo.id },
        }
      : {}),
    externalId: repository.toLowerCase() + '#' + item.number,
    author: item.user.login,
    origin: repository + ' #' + item.number,
    url: 'https://github.com/' + repository + '/issues/' + item.number,
    text: text.length > 24000 ? text.slice(0, 23950) + '\n… 完整内容见原工单' : text,
  }
}
const user = z.object({ type: short, login: short, id: z.int().positive() })
export const githubCommentEvent = z.object({
  action: z.literal('created'),
  repository: issueRepository.extend({ id: z.int().positive() }),
  issue: z.object({
    number: z.int().positive(),
    id: z.int().positive(),
    pull_request: z.unknown().optional(),
  }),
  sender: user,
  comment: z.object({
    id: z.int().positive(),
    issue_url: z.string().max(500),
    user,
    performed_via_github_app: z.unknown(),
    created_at: z.iso.datetime({ offset: true }),
    body: z
      .string()
      .min(1)
      .max(12000)
      .refine((t) => !!t.trim() && !t.includes('\0')),
  }),
})
export function githubComment(
  raw: Buffer,
  secret: string,
  signature: string | undefined,
  link: NonNullable<Project['github']>,
): IncomingReply | null {
  verifyGithub(raw, secret, signature)
  if (!link.replies) return null
  const data = parseGithub(raw)
  const envelope = z.object({ action: z.string(), repository: issueRepository }).parse(data)
  const repository = link.repository.toLowerCase()
  requireThat(
    envelope.repository.full_name.toLowerCase() === repository &&
      envelope.repository.id === link.replies.repositoryId,
    '工单仓库未授权',
    403,
  )
  if (envelope.action !== 'created') return null
  const { sender, issue, comment } = githubCommentEvent.parse(data)
  const actor = comment.user
  if (
    issue.pull_request !== undefined ||
    comment.performed_via_github_app !== null ||
    actor.type !== 'User' ||
    sender.type !== 'User' ||
    sender.id !== actor.id ||
    sender.login !== actor.login ||
    /\[bot\]$/i.test(actor.login) ||
    actor.id === link.replies.serviceId ||
    !link.replies.authors.includes(actor.id) ||
    comment.issue_url.toLowerCase() !==
      'https://api.github.com/repos/' + repository + '/issues/' + issue.number ||
    comment.body.trimStart().startsWith('【VibeOne · ')
  )
    return null
  return {
    provider: 'github',
    repositoryId: link.replies.repositoryId,
    originId: repository + '#' + issue.number,
    objectId: String(issue.id),
    externalId: String(comment.id),
    authorId: String(actor.id),
    author: actor.login,
    postedAt: new Date(comment.created_at).toISOString(),
    text: comment.body,
  }
}

const feishuMessage = z.object({
  sender: z.object({ sender_type: z.literal('user'), sender_id: z.object({ open_id: short }) }),
  message: z.object({
    message_id: short,
    chat_id: short,
    message_type: z.literal('text'),
    content: z.string().max(50000),
  }),
})
export function feishu(data: unknown, chats: string[]): Incoming | null {
  const parsed = feishuMessage.safeParse(data)
  if (!parsed.success || !chats.includes(parsed.data.message.chat_id)) return null
  const { sender, message } = parsed.data
  try {
    const { text } = z.object({ text: content }).parse(JSON.parse(message.content))
    return {
      source: 'feishu',
      chat: { address: message.chat_id },
      externalId: message.message_id,
      origin: message.chat_id,
      author: sender.sender_id.open_id,
      text,
    }
  } catch {
    return null
  }
}
const dingMessage = z.object({
  msgId: short,
  conversationId: short,
  conversationType: z.unknown().optional(),
  robotCode: z.unknown().optional(),
  conversationTitle: z.string().max(180).optional(),
  senderNick: short,
  msgtype: z.literal('text'),
  text: z.object({ content }),
})
export function dingtalk(data: unknown, chats: string[]): Incoming | null {
  const parsed = dingMessage.safeParse(data)
  if (!parsed.success || !chats.includes(parsed.data.conversationId)) return null
  const msg = parsed.data
  return {
    source: 'dingtalk',
    chat: {
      address: msg.conversationId,
      group: msg.conversationType === '2',
      robotCode: typeof msg.robotCode === 'string' ? msg.robotCode : undefined,
    },
    externalId: msg.msgId,
    author: msg.senderNick,
    origin: msg.conversationTitle || msg.conversationId,
    text: msg.text.content,
  }
}
