import { createHmac } from 'node:crypto'
import { z } from 'zod'
import type { Incoming } from './intake.ts'
import { sameToken } from './config.ts'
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
export const issue = z.object({
  action: z.string(),
  repository: z.object({ full_name: short }),
  issue: z.object({
    number: z.number().int().positive(),
    id: z.int().positive().optional(),
    title: z.string().min(1).max(500),
    body: z.string().max(65536).nullable(),
    user: z.object({ login: short }),
  }),
})
export function github(
  raw: Buffer,
  secret: string,
  signature: string | undefined,
  event: string | undefined,
  repository: string,
): Incoming | null {
  const expected = 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex')
  requireThat(sameToken(signature, expected), 'GitHub 签名无效', 401)
  if (event === 'ping') return null
  requireThat(event === 'issues', '只接收 GitHub Issues')
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.toString('utf8'))
  } catch {
    throw new SyntaxError('Invalid JSON')
  }
  const { action, repository: repo, issue: item } = issue.parse(parsed)
  requireThat(repo.full_name.toLowerCase() === repository.toLowerCase(), '工单仓库未授权', 403)
  if (!['opened', 'reopened'].includes(action)) return null
  const text = [item.title, item.body].filter(Boolean).join('\n\n')
  return {
    source: 'github',
    ...(item.id ? { ticket: { number: String(item.number), objectId: String(item.id) } } : {}),
    externalId: repository.toLowerCase() + '#' + item.number,
    author: item.user.login,
    origin: repository + ' #' + item.number,
    url: 'https://github.com/' + repository + '/issues/' + item.number,
    text: text.length > 24000 ? text.slice(0, 23950) + '\n… 完整内容见原工单' : text,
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
