import { randomUUID } from 'node:crypto'
import { executeCommand } from '../apps/server/commands.ts'
import { loadConfig } from '../apps/server/config.ts'
import { Runs } from '../apps/server/runs.ts'
import type { Store } from '../apps/server/store.ts'
import {
  appLink,
  original,
  response,
  messageLab,
  acknowledgement,
  privateQuestions,
  tokenUrl,
  messageUrl,
  tenantToken,
} from '../tests/feishu-questions-fixture.ts'
import { sampleBrief, testKey } from '../tests/fixtures.ts'

// Only this isolated test project can receive a synthetic acknowledgement.
// Require the exact public message in the provider request, including the punctuation.
export async function setupFeishuQuestions(
  config: { users: unknown[]; projects: unknown[] },
  store: Store,
) {
  const users = [
    { id: 'ask_admin', key: 'USER_ASK_ADMIN' },
    { id: 'ask_product', key: 'USER_ASK_PRODUCT' },
  ]
  const project = loadConfig(
    {
      users,
      projects: [
        {
          id: 'ASK',
          name: '飞书追问验收',
          members: [
            { id: 'ask_admin', name: '应用管理员', roles: ['admin'] },
            { id: 'ask_product', name: '产品经理', roles: ['product'] },
          ],
          feishu: structuredClone(appLink),
        },
      ],
    },
    testKey,
  ).projects[0]!
  config.users.push(...users)
  config.projects.push(project)
  const dispatch = messageLab(store, project)
  await dispatch(original)
  await dispatch({ ...original, message_id: 'om_other', chat_id: 'oc_two' })
  const member = project.members.find((m) => m.id === 'ask_product')!
  const { id } = executeCommand({ store, project, member }, new Runs(store), randomUUID(), {
    type: 'requirement.create',
    items: store.list(project.id, 'intake').map((e) => e.id),
    questions: privateQuestions,
    value: { ...sampleBrief, owner: member.id },
  })
  const expected =
    '【VibeOne · ' +
    id +
    ' · Q-2】按哪个时间点和时区统计？跨日或跨月的记录如何归属？请原发送人直接回复本条，群内请同时 @ 本机器人。请勿发敏感信息。'
  let token = false,
    posted = false,
    delivered = false
  const send: typeof fetch = async (input, init) => {
    const body = JSON.parse(String(init?.body))
    if (init?.method !== 'POST' || init.redirect !== 'error')
      throw Error('Unexpected Feishu transport')
    if (
      String(input) === tokenUrl &&
      !token &&
      body.app_id === appLink.appId &&
      body.app_secret === testKey(appLink.secret)
    ) {
      token = true
      return Response.json({ code: 0, tenant_access_token: tenantToken })
    }
    if (
      String(input) !== messageUrl ||
      !token ||
      posted ||
      new Headers(init.headers).get('authorization') !== 'Bearer ' + tenantToken ||
      !/^[a-f0-9-]{36}$/.test(body.uuid) ||
      JSON.stringify(body) !==
        JSON.stringify({
          content: JSON.stringify({ text: expected }),
          msg_type: 'text',
          uuid: body.uuid,
          reply_in_thread: false,
        })
    )
      throw Error('Unexpected Feishu message')
    posted = true
    const { data } = acknowledgement()
    return Response.json({ code: 0, data: { ...data, body: { content: body.content } } })
  }
  // The accepted record must have committed before the official event dispatcher sees the reply.
  async function afterSend(path: string) {
    if (path !== '/api/projects/ASK/requirements/' + id + '/feedback' || !posted || delivered)
      return
    if (store.list(project.id, 'feedback', { requirement: id })[0]?.status !== 'accepted') return
    delivered = true
    const reply = {
      ...response,
      content: JSON.stringify({ text: '@_user_1 ' + JSON.parse(response.content).text }),
      mentions: [{ key: '@_user_1', id: { open_id: 'ou_bot' }, name: '测试机器人' }],
    }
    await dispatch(reply)
    await dispatch(reply)
  }
  return { send, afterSend }
}
