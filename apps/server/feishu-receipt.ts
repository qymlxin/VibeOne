import { z } from 'zod'

export const feishuMessageId = z.string().regex(/^om_[a-zA-Z0-9_-]{1,177}$/)
export const feishuTime = z.string().regex(/^[1-9]\d{12}$/)
// The authenticated event must identify an ordinary, unedited child message.
const directEvent = z.object({
  sender: z.object({ sender_id: z.object({ open_id: z.string().regex(/^\S+$/) }) }),
  message: z.object({
    message_id: feishuMessageId,
    chat_id: z.string().regex(/^\S+$/),
    root_id: feishuMessageId,
    parent_id: feishuMessageId,
    thread_id: z.literal('').nullish(),
    create_time: feishuTime,
    update_time: z.string().nullish(),
    updated: z.literal(false).optional(),
    deleted: z.literal(false).optional(),
  }),
})
export function feishuParent(data: unknown) {
  const parsed = directEvent.safeParse(data)
  if (!parsed.success) return
  const { root_id, parent_id, update_time, create_time } = parsed.data.message
  if (root_id !== parent_id && (!update_time || update_time === create_time)) return parent_id
}
const receipt = z.object({
  data: z.object({
    root_id: feishuMessageId,
    parent_id: feishuMessageId,
    thread_id: z.literal('').nullish(),
    msg_type: z.literal('text'),
    create_time: feishuTime,
    deleted: z.literal(false).optional(),
    updated: z.literal(false).optional(),
    sender: z
      .object({
        sender_type: z.literal('app'),
        id_type: z.string().optional(),
        id: z.string().optional(),
      })
      .optional(),
    body: z.object({ content: z.string().max(4096) }).optional(),
  }),
})

// Call only after checking the exact chat, distinct new message ID and provider acceptance.
// Missing relationship fields leave a normal receipt with no direct-reply evidence.
export function questionPostedAt(
  output: unknown,
  original: string,
  appId: string,
  expected: string,
) {
  const parsed = receipt.safeParse(output)
  if (!parsed.success) return
  const { root_id, parent_id, sender, body, create_time } = parsed.data.data
  if (
    root_id !== original ||
    parent_id !== original ||
    (sender?.id_type === 'app_id' && sender.id !== appId)
  )
    return
  if (body) {
    try {
      if (JSON.parse(body.content)?.text !== expected) return
    } catch {
      return
    }
  }
  return new Date(Number(create_time)).toISOString()
}
