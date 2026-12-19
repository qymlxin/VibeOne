import { Webhook } from 'standardwebhooks'
import { z } from 'zod'
import { gitlabGraphqlInt } from '../../packages/contracts/gitlab-replies.ts'
import { type Project } from './config.ts'
import { type Incoming } from './intake.ts'
import { Problem, requireThat } from './errors.ts'

export const messageId = z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/)
export const messageTime = z.string().regex(/^[1-9][0-9]{0,11}$/)
const authentication = z.object({
  'x-gitlab-event': z.string().optional(),
  'webhook-id': messageId,
  'webhook-timestamp': messageTime,
  'webhook-signature': z.string().min(1).max(4096),
})
const identity = z.object({
  object_kind: z.string(),
  project: z.object({ id: z.int().positive(), web_url: z.url().max(1000) }),
})
const eventKind = identity.extend({
  object_attributes: z.object({ action: z.string(), confidential: z.boolean().nullish() }),
})
export const gitlabIssue = identity.extend({
  object_kind: z.literal('issue'),
  user: z.object({ username: z.string().trim().min(1).max(180) }),
  object_attributes: z.object({
    project_id: z.int().positive(),
    id: z.int().positive().optional(),
    title: z.string().trim().min(1).max(500),
    description: z.string().nullable().optional(),
    confidential: z.literal(false),
    iid: z.int().positive(),
    action: z.enum(['open', 'reopen']),
  }),
})

export const gitlabOriginal = gitlabIssue.extend({
  event_type: z.literal('issue'),
  object_attributes: gitlabIssue.shape.object_attributes.extend({
    action: z.literal('open'),
    type: z.literal('Issue'),
    id: gitlabGraphqlInt,
    created_at: z.iso.datetime({ offset: true }),
  }),
})

export function freshGitlabEvent(created: string, signed: number) {
  const posted = Date.parse(created)
  return Math.abs(posted - signed) <= 300_000 && Math.abs(posted - Date.now()) <= 300_000
}

export function verifyGitlab(
  raw: Buffer,
  headers: unknown,
  link: NonNullable<Project['gitlab']>,
  token: string,
) {
  const signature = authentication.safeParse(headers)
  requireThat(signature.success, 'GitLab 签名信息不完整', 401)
  let data: unknown
  try {
    data = new Webhook(token).verify(raw, signature.data)
  } catch (error) {
    if (error instanceof SyntaxError) throw new SyntaxError('Invalid JSON')
    throw new Problem(401, 'invalid_signature', 'GitLab 签名或时间无效')
  }
  const { project, object_kind } = identity.parse(data)
  requireThat(
    project.id === link.projectId && project.web_url === link.projectUrl,
    'GitLab 项目未授权',
    403,
  )
  return {
    data,
    kind: object_kind,
    event: signature.data['x-gitlab-event'],
    signed: Number(signature.data['webhook-timestamp']) * 1000,
  }
}

export function gitlab(
  raw: Buffer,
  headers: unknown,
  link: NonNullable<Project['gitlab']>,
  token: string,
): Incoming | null {
  const { data, kind, event, signed } = verifyGitlab(raw, headers, link, token)
  if (kind !== 'issue') return null
  const { object_attributes: attrs } = eventKind.parse(data)
  if (attrs.confidential !== false || !['open', 'reopen'].includes(attrs.action)) return null
  const { user, object_attributes: item } = gitlabIssue.parse(data)
  requireThat(item.project_id === link.projectId, '工单所属项目不匹配', 403)
  // Older issues and reopen events still use the existing intake and posting rules.
  const original = link.replies && event === 'Issue Hook' && gitlabOriginal.safeParse(data)
  const bound =
    original &&
    original.success &&
    freshGitlabEvent(original.data.object_attributes.created_at, signed)
  const text = [item.title, item.description].filter(Boolean).join('\n\n')
  const url = new URL(link.projectUrl)
  return {
    source: 'gitlab',
    ...(item.id
      ? {
          ticket: {
            number: String(item.iid),
            objectId: String(item.id),
            ...(bound ? { repositoryId: link.projectId } : {}),
          },
        }
      : {}),
    externalId: JSON.stringify([url.origin, link.projectId, item.iid]),
    author: user.username,
    origin: url.pathname.split('/').at(-1) + ' #' + item.iid,
    url: link.projectUrl + '/-/issues/' + item.iid,
    text: text.length > 24000 ? text.slice(0, 23950) + '\n… 完整内容见原工单' : text,
  }
}
