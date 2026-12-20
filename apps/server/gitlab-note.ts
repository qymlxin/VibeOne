import { z } from 'zod'
import { gitlabGraphqlInt } from '../../packages/contracts/gitlab-replies.ts'
import type { Project } from './config.ts'
import { freshGitlabEvent, verifyGitlab } from './gitlab.ts'

const positive = z.int().positive()
const no = z.literal(false)
export const gitlabIssueNote = z.object({
  object_kind: z.literal('note'),
  event_type: z.literal('note'),
  project_id: gitlabGraphqlInt,
  merge_request: z.never().optional(),
  commit: z.never().optional(),
  snippet: z.never().optional(),
  project: z.object({
    id: gitlabGraphqlInt,
    web_url: z.url().max(1000),
    path_with_namespace: z.string().optional(),
  }),
  user: z.object({
    id: positive,
    username: z.string().regex(/^[\w.-]{1,180}$/),
    bot: no.optional(),
    human: z.literal(true).optional(),
    active: z.literal(true).optional(),
  }),
  issue: z.object({
    type: z.literal('Issue'),
    id: gitlabGraphqlInt,
    iid: positive,
    project_id: gitlabGraphqlInt,
    confidential: no,
  }),
  object_attributes: z.object({
    action: z.literal('create'),
    id: positive,
    project_id: gitlabGraphqlInt,
    author_id: positive,
    noteable_type: z.literal('Issue'),
    noteable_id: gitlabGraphqlInt,
    system: no,
    internal: no,
    confidential: no.optional(),
    imported: no.optional(),
    // No threaded, diff or media notes.
    type: z.null().optional(),
    attachment: z.null().optional(),
    line_code: z.null().optional(),
    commit_id: z.literal('').nullish(),
    updated_by_id: z.null().optional(),
    created_at: z.iso.datetime({ offset: true }),
    updated_at: z.iso.datetime({ offset: true }),
    url: z.url().max(1100),
    note: z
      .string()
      .min(1)
      .max(12000)
      .refine((t) => !!t.trim() && !t.includes('\0')),
  }),
})

export type GitlabCandidate = {
  provider: 'gitlab'
  projectId: number
  projectUrl: string
  issueNumber: number
  originId: string
  objectId: string
  externalId: string
  authorId: string
  author: string
  postedAt: string
  text: string
}

// Only a candidate. The signed body cannot prove that the current author is a human.
export function gitlabNote(
  raw: Buffer,
  headers: unknown,
  link: NonNullable<Project['gitlab']>,
  token: string,
): GitlabCandidate | null {
  const { data, event, kind, signed } = verifyGitlab(raw, headers, link, token)
  const policy = link.replies
  if (!policy?.audienceApproved || kind !== 'note' || event !== 'Note Hook') return null
  const result = gitlabIssueNote.safeParse(data)
  if (!result.success) return null
  const { object_attributes: note, project_id, project, issue, user } = result.data
  const url = new URL(link.projectUrl)
  if (
    project_id !== link.projectId ||
    note.project_id !== link.projectId ||
    issue.project_id !== link.projectId ||
    (project.path_with_namespace !== undefined &&
      project.path_with_namespace !== url.pathname.slice(1)) ||
    note.noteable_id !== issue.id ||
    note.author_id !== user.id ||
    user.id === policy.serviceId ||
    user.id === policy.readerId ||
    !policy.authors.includes(user.id) ||
    note.created_at !== note.updated_at ||
    !freshGitlabEvent(note.created_at, signed) ||
    note.note.trimStart().startsWith('【VibeOne · ')
  )
    return null
  const suffix = issue.iid + '#note_' + note.id
  if (
    !['/-/issues/', '/-/work_items/', '/issues/'].some(
      (path) => note.url === link.projectUrl + path + suffix,
    )
  )
    return null
  return {
    provider: 'gitlab',
    projectId: link.projectId,
    projectUrl: link.projectUrl,
    issueNumber: issue.iid,
    originId: JSON.stringify([url.origin, link.projectId, issue.iid]),
    objectId: String(issue.id),
    externalId: String(note.id),
    authorId: String(user.id),
    author: user.username,
    postedAt: new Date(note.created_at).toISOString(),
    text: note.note,
  }
}
