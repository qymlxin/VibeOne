import { loadConfig } from '../apps/server/config.ts'
import { receiveChat } from '../apps/server/chat.ts'
import { feishuDelivery, dingtalk } from '../apps/server/channels.ts'
import { intakeDraftRequest } from '../packages/contracts/intake-drafts.ts'
import type { Store } from '../apps/server/store.ts'
import { testKey } from '../tests/fixtures.ts'

export const draftLabUrl = 'https://clip.team.example/v1/intake'
const key = 'CLIP_DRAFT'
export function setupExcerpts(config: { users: unknown[]; projects: unknown[] }, store: Store) {
  const users = [{ id: 'clip_admin', key: 'USER_CLIP_ADMIN' }]
  const project = loadConfig(
    {
      users,
      projects: [
        {
          id: 'CLIP',
          name: '片段收件验收',
          members: [{ id: 'clip_admin', name: '整理负责人', roles: ['admin'] }],
          bot: { provider: 'enterprise', url: draftLabUrl, key },
          dingtalk: { appId: 'clip-ding', secret: 'CLIP_DING', conversations: ['cid_clip'] },
          feishu: { appId: 'cli_clip', secret: 'CLIP_FEISHU', conversations: ['oc_clip'] },
        },
      ],
    },
    testKey,
  ).projects[0]!
  config.users.push(...users)
  config.projects.push(project)
  receiveChat(
    store,
    project,
    dingtalk(
      {
        conversationId: 'cid_clip',
        conversationType: '2',
        conversationTitle: '门店账务',
        senderNick: '张店长',
        msgId: 'clip-one',
        msgtype: 'text',
        text: { content: '工号 DD42\r\n门店经理能导出账单🔒。' },
      },
      project.dingtalk!.conversations,
    ),
  )
  receiveChat(
    store,
    project,
    feishuDelivery(
      {
        app_id: 'cli_clip',
        sender: { sender_type: 'user', sender_id: { open_id: 'ou_clip' } },
        message: {
          message_id: 'om_clip',
          chat_id: 'oc_clip',
          message_type: 'text',
          content: JSON.stringify({ text: '保留退款行。电话 XT24。金额显示为负数。' }),
        },
      },
      project.feishu!,
    ),
  )
}

// Only the approved copies can receive a draft. No actual network listener or real credentials.
export async function reviewExcerpts(init?: RequestInit) {
  const raw = String(init?.body)
  const input = intakeDraftRequest.parse(JSON.parse(raw))
  if (
    init?.method !== 'POST' ||
    init.redirect !== 'error' ||
    new Headers(init.headers).get('authorization') !== 'Bearer ' + testKey(key) ||
    /DD42|XT24|ou_clip|cid_clip|张店长/.test(raw) ||
    JSON.stringify(input.messages) !==
      JSON.stringify(['〔已省略〕门店经理能导出账单🔒。', '保留退款行。〔已省略〕金额显示为负数。'])
  )
    return new Response('', { status: 422 })
  return Response.json({
    request: input.request,
    format: input.format,
    draft: {
      title: '按门店导出净额',
      description: '门店对账与退款数据核对。',
      criteria: ['经理可导出本店账单', '退款金额为负数'],
      questions: [],
    },
    references: [[1], [2]],
  })
}
