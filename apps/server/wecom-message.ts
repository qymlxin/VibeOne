import { z } from 'zod'
import { wecomId } from '../../packages/contracts/wecom-scope.ts'
import type { WecomCheck, WecomEvidence } from '../../packages/contracts/wecom.ts'
import { digest, type Project } from './config.ts'
import type { Incoming } from './intake.ts'

// Only known SDK text fields are eligible. In particular, alternative sender, bot,
// enterprise and time fields must never be treated as missing evidence.
const frame = z.strictObject({
  cmd: z.literal('aibot_msg_callback'),
  errcode: z.literal(0).optional(),
  errmsg: z.string().optional(),
  headers: z.object({ req_id: z.string().max(500).regex(/^\S+$/) }),
  body: z.strictObject({
    msgid: z
      .string()
      .regex(/^[A-Za-z0-9._:@+\/=-]{1,300}$/)
      .refine((s) => !s.includes('://')),
    aibotid: wecomId,
    chatid: wecomId.optional(),
    chattype: z.enum(['single', 'group']),
    from: z.strictObject({ userid: wecomId, corpid: wecomId.optional() }),
    create_time: z.int().positive().optional(),
    msgtype: z.literal('text'),
    text: z.object({
      content: z
        .string()
        .max(24000)
        .refine((s) => !!s.trim() && !s.includes('\0')),
    }),
    quote: z.unknown().optional(),
    response_url: z.unknown().optional(),
  }),
})

type Link = NonNullable<Project['wecom']>
type Chat = WecomEvidence['chat']

export function wecomPolicy(p: Project) {
  return p.wecom ? digest(JSON.stringify([p.id, 'wecom', p.wecom])) : undefined
}

function permitted(link: Link, chat: Chat, address: string, sender: string) {
  if (sender === link.botId) return false
  if (chat === 'single') return address === sender && link.directUsers.includes(sender)
  return link.groups.some(({ chatId, userId }) => chatId === address && userId === sender)
}
function conversation(project: string, link: Link, chat: Chat, address: string) {
  return digest(JSON.stringify([project, 'wecom', link.corpId, link.botId, chat, address]))
}
function externalId(link: Link, messageId: string) {
  return digest(JSON.stringify([link.botId, messageId]))
}
export function wecomConversation(project: Project, entry: Incoming) {
  const link = project.wecom,
    proof = entry.wecom,
    route = entry.chat
  if (
    !link ||
    !proof ||
    !route ||
    proof.policy !== wecomPolicy(project) ||
    route.appId !== link.botId ||
    !permitted(link, proof.chat, route.address, entry.author) ||
    entry.externalId !== externalId(link, proof.messageId)
  )
    return
  return conversation(project.id, link, proof.chat, route.address)
}

type Check = { check: WecomCheck; entry?: Incoming }
// All host times are milliseconds. The callback creation time is in whole Unix seconds.
export function wecomMessage(
  project: Project,
  raw: unknown,
  authenticated: number,
  now: number,
): Check {
  const parsed = frame.safeParse(raw)
  if (!parsed.success) return { check: 'invalid' }
  const link = project.wecom,
    msg = parsed.data.body
  const { userid, corpid } = msg.from
  const group = msg.chattype === 'group'
  const address = group ? msg.chatid : userid
  if (
    !link ||
    msg.aibotid !== link.botId ||
    !address ||
    (!group && Object.hasOwn(msg, 'chatid')) ||
    !permitted(link, msg.chattype, address, userid) ||
    (corpid !== undefined && corpid !== link.corpId) ||
    msg.text.content.includes('【VibeOne · ')
  )
    return { check: 'identity' }
  const sent = msg.create_time
  if (
    (corpid === undefined && Object.hasOwn(msg.from, 'corpid')) ||
    (sent === undefined && Object.hasOwn(msg, 'create_time'))
  )
    return { check: 'invalid' }
  if (
    !Number.isSafeInteger(authenticated) ||
    !Number.isSafeInteger(now) ||
    authenticated <= 0 ||
    now < authenticated ||
    now > 8_640_000_000_000_000 - 60_000
  )
    return { check: 'failed' }
  const seconds = Math.floor(now / 1000)
  if (
    sent !== undefined &&
    (sent < Math.floor(authenticated / 1000) || sent < seconds - 300 || sent > seconds + 60)
  )
    return { check: 'expired' }
  if ((!corpid && !link.allowMissingCorp) || (!sent && !link.allowMissingTime))
    return { check: !corpid && !sent ? 'missingBoth' : !corpid ? 'missingCorp' : 'missingTime' }
  return {
    check: corpid && sent ? 'accepted' : 'limited',
    entry: {
      source: 'wecom',
      author: userid,
      origin: group
        ? '群聊 · #' + conversation(project.id, link, msg.chattype, address).slice(0, 8)
        : '私聊',
      chat: { address, appId: link.botId },
      text: msg.text.content,
      externalId: externalId(link, msg.msgid),
      wecom: {
        messageId: msg.msgid,
        corporate: !!corpid,
        ...(sent ? { sentAt: new Date(sent * 1000).toISOString() } : {}),
        policy: wecomPolicy(project)!,
        chat: msg.chattype,
      },
    },
  }
}
