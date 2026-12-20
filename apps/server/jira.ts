import { createHmac } from 'node:crypto'
import { z } from 'zod'
import { jiraTarget } from '../../packages/contracts/jira-target.ts'
import { sameToken, type Project } from './config.ts'
import { requireThat } from './errors.ts'
import type { Incoming } from './intake.ts'

const { projectId: numeric, projectKey: key } = jiraTarget.shape
const document = z.object({
  version: z.literal(1),
  type: z.literal('doc'),
  content: z.array(z.unknown()),
})
const envelope = z.object({ webhookEvent: z.string().trim().min(1) })
const issue = z.object({
  id: numeric,
  self: z.string().max(500),
  key: z.string().regex(/^[A-Z][A-Z0-9_]{1,31}-[1-9]\d{0,19}$/),
  fields: z.object({
    project: z.object({ id: numeric, key }),
    security: z.unknown().optional(),
    labels: z.array(z.string()).nullish(),
  }),
})
const created = z.object({ webhookEvent: z.literal('jira:issue_created'), issue })
export const jiraIssue = created.extend({
  user: z.object({ displayName: z.string().max(500).nullish() }).nullish(),
  issue: issue.extend({
    fields: issue.shape.fields.extend({
      security: z.null(),
      summary: z.string().trim().min(1).max(500),
      description: z.union([z.string(), document]).nullish(),
    }),
  }),
})

const containers = new Set([
  'paragraph',
  'heading',
  'blockquote',
  'bulletList',
  'orderedList',
  'listItem',
  'codeBlock',
  'panel',
  'table',
  'tableRow',
  'tableCell',
  'tableHeader',
  'expand',
  'nestedExpand',
  'taskList',
  'taskItem',
])
// Only process text, line breaks and blocks. Never render marks or walk object attributes.
function extract(doc: z.infer<typeof document>) {
  let nodes = 0
  const lines: string[] = []
  function visit(content: unknown[], depth: number) {
    requireThat(depth <= 20, 'Jira 文档层级过深')
    for (const value of content) {
      requireThat(++nodes <= 6000, 'Jira 文档节点过多')
      if (!value || typeof value !== 'object') continue
      const part = value as { type?: unknown; text?: unknown; content?: unknown }
      if (part.type === 'text' && typeof part.text === 'string') lines.push(part.text)
      else if (part.type === 'hardBreak') lines.push('\n')
      else if (
        typeof part.type === 'string' &&
        containers.has(part.type) &&
        Array.isArray(part.content)
      ) {
        visit(part.content, depth + 1)
        if (lines.length && lines.at(-1) !== '\n') lines.push('\n')
      }
    }
  }
  visit(doc.content, 0)
  return lines.join('').trim()
}
type JiraLink = NonNullable<Project['jira']>
type Classification =
  | { status: 'compatible'; item: Incoming }
  | {
      status: 'other_event' | 'outside_scope' | 'label_missing' | 'security_missing' | 'restricted'
    }

function classify(raw: Buffer, link: JiraLink): Classification {
  let payload: unknown
  try {
    payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw))
  } catch {
    throw new SyntaxError('Invalid JSON')
  }
  if (envelope.parse(payload).webhookEvent !== 'jira:issue_created')
    return { status: 'other_event' }
  const { issue: item } = created.parse(payload)
  const { project, security, labels } = item.fields
  if (
    project.id !== link.projectId ||
    project.key !== link.projectKey ||
    !item.key.startsWith(project.key + '-') ||
    !['2', '3'].some((v) => item.self === link.site + '/rest/api/' + v + '/issue/' + item.id)
  )
    return { status: 'outside_scope' }
  if (!labels?.includes(link.label)) return { status: 'label_missing' }
  if (security === undefined) return { status: 'security_missing' }
  if (security !== null) return { status: 'restricted' }
  const {
    user,
    issue: {
      fields: { summary, description },
    },
  } = jiraIssue.parse(payload)
  const detail =
    typeof description === 'string' ? description.trim() : description && extract(description)
  const text = [summary, detail].filter(Boolean).join('\n\n')
  return {
    status: 'compatible',
    item: {
      source: 'jira',
      ticket: { number: item.id, objectId: item.id },
      externalId: JSON.stringify([link.site, link.projectId, item.id]),
      author: user?.displayName?.trim().slice(0, 180) || 'Jira',
      origin: item.key,
      url: link.site + '/browse/' + item.key,
      text:
        text.length <= 24000
          ? text
          : text.slice(0, 23950).replace(/[\uD800-\uDBFF]$/, '') + '\n… 完整内容见原工单',
    },
  }
}

// The offline upgrade check exposes classification only. It cannot supply trusted intake.
export function checkJiraSample(raw: Buffer, link: JiraLink) {
  try {
    return classify(raw, link).status
  } catch {
    return 'invalid_event' as const
  }
}

export function jira(
  raw: Buffer,
  signature: string | undefined,
  link: NonNullable<Project['jira']>,
  token: string,
): Incoming | null {
  const expected = 'sha256=' + createHmac('sha256', token).update(raw).digest('hex')
  requireThat(sameToken(signature, expected), 'Jira 签名无效', 401)
  const result = classify(raw, link)
  requireThat(result.status !== 'outside_scope', 'Jira 站点或项目未授权', 403)
  requireThat(
    result.status !== 'security_missing',
    'Jira 建单事件缺少 issue.fields.security，请核对授权和事件结构。',
    422,
    'jira_security_missing',
  )
  return result.status === 'compatible' ? result.item : null
}
