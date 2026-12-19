import { z } from 'zod'
import { limitedText } from '../../packages/contracts/http.ts'
import type { ReplyAddress } from '../../packages/contracts/feedback.ts'
import type { Config, Project } from './config.ts'
import { feishuMessageId, questionPostedAt } from './feishu-receipt.ts'
import { identity } from './return-address.ts'

export type PostResult =
  | { state: 'accepted'; reference: string; postedAt?: string }
  | { state: 'rejected' | 'unknown'; reason: string }
export type PostRequest = {
  project: Project
  route: ReplyAddress
  message: string
  request: string
  question?: true
  current: () => boolean
}
export type PostFeedback = (input: PostRequest) => Promise<PostResult>
const ticketNumber = z.int().positive()
const reference = z.string().regex(/^[a-zA-Z0-9_.:=+\/~\-]{1,512}$/)
const token = z.string().regex(/^[\x21-\x7e]{1,8192}$/)
const numeric = z.string().regex(/^[1-9][0-9]{0,19}$/)
const rejected = (reason: string): PostResult => ({ state: 'rejected', reason })
const unknown = (): PostResult => ({ state: 'unknown', reason: '回执未确认，请先在原渠道核对。' })
const accepted = (id: string): PostResult => ({ state: 'accepted', reference: reference.parse(id) })
const denied = () => rejected('原工单、站点或可见性已变化，请核对授权。')
const bearer = (value: string) => ({ Authorization: 'Bearer ' + token.parse(value) })
// A single network attempt, bounded responses, no redirects or transport-level retries.
export function poster(config: Config, send: typeof fetch = fetch): PostFeedback {
  return async ({ project, route, message, request, question, current }) => {
    if (question && (route.provider !== 'feishu' || !current())) return denied()
    if (!route.authority || route.authority !== identity(project, route.provider)) return denied()
    let writing = false
    const signal = AbortSignal.timeout(14000)
    async function call(
      url: string,
      headers: Record<string, string>,
      payload?: object,
      post = false,
    ) {
      if (!url.startsWith('https://')) throw Error()
      if (post && !current()) throw Error()
      if (post) writing = true
      const response = await send(url, {
        method: payload ? 'POST' : 'GET',
        redirect: 'error',
        headers: {
          Accept: 'application/json',
          ...headers,
          ...(payload ? { 'Content-Type': 'application/json' } : {}),
        },
        body: payload ? JSON.stringify(payload) : undefined,
        signal,
      })
      if (!response.ok) {
        if ([400, 401, 403, 404, 405, 410, 413, 415, 422, 429].includes(response.status))
          writing = false
        await response.body?.cancel()
        throw Error()
      }
      return JSON.parse(await limitedText(response, post ? 512 * 1024 : 1024 * 1024)) as unknown
    }
    try {
      switch (route.provider) {
        case 'github': {
          const link = project.github!,
            repo = link.repository
          const url =
            'https://api.github.com/repos/' + repo + '/issues/' + numeric.parse(route.address)
          const headers = {
            ...bearer(config.secret(link.feedback!.token)),
            'User-Agent': 'VibeOne-Feedback',
            Accept: 'application/vnd.github+json',
          }
          const issue = z
            .object({
              id: ticketNumber,
              number: ticketNumber,
              html_url: z.string(),
              pull_request: z.unknown().optional(),
              locked: z.boolean(),
            })
            .parse(await call(url, headers))
          if (
            issue.pull_request ||
            issue.locked ||
            String(issue.id) !== route.objectId ||
            String(issue.number) !== route.address ||
            issue.html_url.toLowerCase() !==
              'https://github.com/' + repo.toLowerCase() + '/issues/' + route.address
          )
            return denied()
          const result = z
            .object({ id: ticketNumber, issue_url: z.string() })
            .parse(await call(url + '/comments', headers, { body: message }, true))
          return result.issue_url.toLowerCase() === url.toLowerCase()
            ? accepted(String(result.id))
            : unknown()
        }
        case 'gitlab': {
          const link = project.gitlab!
          const url =
            new URL(link.projectUrl).origin +
            '/api/v4/projects/' +
            link.projectId +
            '/issues/' +
            numeric.parse(route.address)
          const headers = { 'PRIVATE-TOKEN': token.parse(config.secret(link.feedback!.token)) }
          const issue = z
            .object({
              id: ticketNumber,
              iid: ticketNumber,
              project_id: ticketNumber,
              confidential: z.boolean(),
              web_url: z.string(),
            })
            .parse(await call(url, headers))
          if (
            issue.confidential ||
            String(issue.id) !== route.objectId ||
            String(issue.iid) !== route.address ||
            issue.project_id !== link.projectId ||
            issue.web_url !== link.projectUrl + '/-/issues/' + route.address
          )
            return denied()
          const result = z
            .object({
              id: ticketNumber,
              noteable_id: ticketNumber,
              noteable_type: z.literal('Issue'),
            })
            .parse(await call(url + '/notes', headers, { body: message }, true))
          return result.noteable_id === issue.id ? accepted(String(result.id)) : unknown()
        }
        case 'jira': {
          const link = project.jira!,
            access = link.feedback!
          const base =
            'https://api.atlassian.com/ex/jira/' + z.uuid().parse(access.cloudId) + '/rest/api/3'
          const headers = bearer(config.secret(access.token))
          const info = z
            .object({ baseUrl: z.string() })
            .parse(await call(base + '/serverInfo', headers))
          if (info.baseUrl !== link.site) return denied()
          const url = base + '/issue/' + numeric.parse(route.address)
          const issue = z
            .object({
              id: numeric,
              key: z.string(),
              fields: z.object({
                project: z.object({ id: numeric, key: z.string() }),
                labels: z.array(z.string()),
                security: z.null(),
              }),
            })
            .parse(await call(url + '?fields=project,security,labels', headers))
          if (
            issue.id !== route.objectId ||
            issue.fields.project.id !== link.projectId ||
            issue.fields.project.key !== link.projectKey ||
            !issue.key.startsWith(link.projectKey + '-') ||
            !issue.fields.labels.includes(link.label)
          )
            return denied()
          const body = {
            type: 'doc',
            version: 1,
            content: [{ type: 'paragraph', content: [{ type: 'text', text: message }] }],
          }
          const result = z
            .object({ id: numeric })
            .parse(await call(url + '/comment', headers, { body }, true))
          return accepted(result.id)
        }
        case 'feishu': {
          const app = project.feishu!
          if (!app.feedback?.conversations.includes(route.address)) return denied()
          const msg = z
            .string()
            .regex(/^[a-zA-Z0-9_-]{1,180}$/)
            .parse(route.objectId)
          if (question && !feishuMessageId.safeParse(msg).success) return denied()
          const base = 'https://open.feishu.cn/open-apis'
          const auth = z
            .object({ code: z.literal(0), tenant_access_token: token })
            .parse(
              await call(
                base + '/auth/v3/tenant_access_token/internal',
                {},
                { app_id: app.appId, app_secret: config.secret(app.secret) },
              ),
            )
          const output = await call(
            base + '/im/v1/messages/' + msg + '/reply',
            bearer(auth.tenant_access_token),
            {
              content: JSON.stringify({ text: message }),
              msg_type: 'text',
              uuid: request,
              ...(question ? { reply_in_thread: false } : {}),
            },
            true,
          )
          const result = z
            .object({
              code: z.int(),
              data: z.object({ message_id: reference, chat_id: z.string() }).nullish(),
            })
            .parse(output)
          if (result.code !== 0) return rejected('飞书拒绝了该请求，请检查应用权限与原消息。')
          if (result.data?.chat_id !== route.address) return unknown()
          const id = result.data.message_id
          if (!question) return accepted(id)
          if (!feishuMessageId.safeParse(id).success || id === msg) return unknown()
          const postedAt = questionPostedAt(output, msg, app.appId, message)
          return postedAt ? { state: 'accepted', reference: id, postedAt } : accepted(id)
        }
        case 'dingtalk': {
          const app = project.dingtalk!
          if (!app.feedback?.conversations.includes(route.address)) return denied()
          const base = 'https://api.dingtalk.com/v1.0'
          const auth = z
            .object({ accessToken: token })
            .parse(
              await call(
                base + '/oauth2/accessToken',
                {},
                { appKey: app.appId, appSecret: config.secret(app.secret) },
              ),
            )
          const result = z.object({ processQueryKey: reference }).parse(
            await call(
              base + '/robot/groupMessages/send',
              { 'x-acs-dingtalk-access-token': auth.accessToken },
              {
                openConversationId: route.address,
                robotCode: app.feedback.robotCode,
                msgKey: 'sampleText',
                msgParam: JSON.stringify({ content: message }),
              },
              true,
            ),
          )
          return accepted(result.processQueryKey)
        }
      }
    } catch {
      return writing ? unknown() : rejected('未发出，请核对当前授权、渠道配置和网络。')
    }
  }
}
