import type { QuestionMenu, QuestionTemplate } from '../packages/contracts/feishu-questions.ts'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { EventDispatcher, LoggerLevel } from '@larksuiteoapi/node-sdk'
import { receiveChat } from '../apps/server/chat.ts'
import { feishuDelivery } from '../apps/server/channels.ts'
import { executeCommand } from '../apps/server/commands.ts'
import type { Project } from '../apps/server/config.ts'
import { Runs } from '../apps/server/runs.ts'
import type { Store } from '../apps/server/store.ts'
import { feishuQuestionMenu } from '../packages/contracts/feishu-questions.ts'
import { replyFixture } from './replies-fixture.ts'
import { sampleBrief, testKey } from './fixtures.ts'

export const appLink = {
  appId: 'cli_questions',
  secret: 'FEISHU_ASK_APP',
  conversations: ['oc_one', 'oc_two', 'oc_inbound', 'oc_outbound'],
  feedback: { conversations: ['oc_one', 'oc_two', 'oc_outbound'] },
  replies: { conversations: ['oc_one', 'oc_two', 'oc_inbound'] },
}
export const privateQuestions = [
  '内部账号只能看到哪个门店？',
  '内部结算按退款操作时间还是到账时间统计？',
]
export const original = {
  message_id: 'om_root',
  chat_id: 'oc_one',
  chat_type: 'group',
  message_type: 'text',
  create_time: '1797600000000',
  content: JSON.stringify({ text: '原始正文 PRIVATE-ORDER-481' }),
}
export const response = {
  ...original,
  message_id: 'om_reply',
  root_id: 'om_root',
  parent_id: 'om_ask',
  create_time: '1797600020000',
  content: JSON.stringify({ text: '业务回复，采用退款实际完成时间。' }),
}
export function messageLab(store: Store, project: Project) {
  const events = new EventDispatcher({ loggerLevel: LoggerLevel.fatal }).register({
    'im.message.receive_v1': async (data) => {
      receiveChat(store, project, feishuDelivery(data, project.feishu!))
    },
  })
  return (message: object, user = 'ou_customer', app_id = appLink.appId, sender_type = 'user') =>
    events.invoke({
      schema: '2.0',
      header: { event_type: 'im.message.receive_v1', event_id: randomUUID(), app_id },
      event: { sender: { sender_id: { open_id: user }, sender_type }, message },
    })
}

export async function setupQuestions(
  t: TestContext,
  feedbackHttp?: typeof fetch,
  questions = privateQuestions,
) {
  const base = await replyFixture(t, { patch: { feishu: structuredClone(appLink) }, feedbackHttp })
  const { ctx, store, app, project } = base
  const dispatch = messageLab(store, project)
  await dispatch(original)
  const source = store.list('ONE', 'intake')[0]!.id
  const runs = new Runs(store)
  const apply = (action: unknown) => executeCommand(ctx, runs, randomUUID(), action)
  const { id } = apply({
    type: 'requirement.create',
    items: [source],
    questions,
    value: sampleBrief,
  })
  const item = () => store.get('ONE', 'requirement', id)
  const ref = () => ({ id, version: item().version })
  const call = (path: string, body?: object, role = 'PRODUCT', p = 'ONE') =>
    app.inject({
      method: body ? 'POST' : 'GET',
      url: '/api/projects/' + p + '/' + path,
      payload: body,
      headers: { host: 'work.example', authorization: 'Bearer ' + testKey('USER_' + role) },
    })
  const path = 'requirements/' + id + '/feedback'
  const query = (key = source) => path + '/questions?source=' + key
  const read = (key = source, role = 'PRODUCT') => call(query(key), undefined, role)
  const menu = async (key = source, role = 'PRODUCT') =>
    feishuQuestionMenu.parse((await read(key, role)).json())
  return { ...base, runs, call, apply, item, ref, id, source, dispatch, read, path, query, menu }
}

export function choice(
  menu: QuestionMenu,
  questionId = 'Q-2',
  template: QuestionTemplate = 'time',
) {
  const chosen = menu.questions
    .find((q) => q.id === questionId)!
    .options.find((o) => o.template === template)!
  const body = {
    action: 'ask',
    source: menu.source,
    questionId,
    template,
    review: chosen.review,
    confirmed: true,
  } as const
  return { chosen, body }
}
export const tenantToken = 'mock-token-ask'
export const tokenUrl = 'https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal'
export const messageUrl = 'https://open.feishu.cn/open-apis/im/v1/messages/om_root/reply'
export function acknowledgement(message_id = 'om_ask') {
  return {
    code: 0,
    data: {
      chat_id: original.chat_id,
      message_id,
      root_id: original.message_id,
      parent_id: original.message_id,
      msg_type: 'text',
      create_time: '1797600010000',
      updated: false,
      deleted: false,
    },
  }
}
export function transport(
  result: (send: number) => unknown = () => acknowledgement(),
  onToken?: () => void,
) {
  const requests: { url: string; init: RequestInit }[] = []
  let sends = 0
  const http: typeof fetch = async (input, init) => {
    const url = String(input)
    requests.push({ url, init: init! })
    if (url === tokenUrl) {
      onToken?.()
      return Response.json({ code: 0, tenant_access_token: tenantToken })
    }
    if (url !== messageUrl) throw Error('Unexpected destination')
    return Response.json(await result(++sends))
  }
  return { http, requests, sends: () => sends }
}
