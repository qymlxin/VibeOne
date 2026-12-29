import { z } from 'zod'
import { gitlabGraphql, gitlabGraphqlInt } from '../../packages/contracts/gitlab-replies.ts'
import { limitedText } from './http.ts'
import type { Config, Project } from './config.ts'
import type { GitlabCandidate } from './gitlab-note.ts'
import { Problem } from './errors.ts'

// Only two global object IDs leave the server. Values in a webhook never determine the endpoint or query.
const query = `query VibeOneVerifyIssueNote($issue: IssueID!, $note: NoteID!) {
  currentUser { id active }
  issue(id: $issue) { id iid projectId confidential }
  note(id: $note) {
    id noteableType noteableId internal system imported
    createdAt updatedAt lastEditedAt lastEditedBy { id }
    author { id active bot human }
    project { id fullPath }
  }
}`

const time = z.iso.datetime({ offset: true })
const proof = z.object({
  currentUser: z.object({ id: z.string(), active: z.literal(true) }),
  issue: z.object({
    id: z.string(),
    iid: z.string(),
    projectId: gitlabGraphqlInt,
    confidential: z.literal(false),
  }),
  note: z.object({
    id: z.string(),
    noteableType: z.literal('Issue'),
    noteableId: gitlabGraphqlInt,
    internal: z.literal(false),
    imported: z.literal(false),
    system: z.literal(false),
    createdAt: time,
    updatedAt: time,
    lastEditedAt: time,
    lastEditedBy: z.null(),
    author: z.object({
      id: z.string(),
      active: z.literal(true),
      bot: z.literal(false),
      human: z.literal(true),
    }),
    project: z.object({ id: z.string(), fullPath: z.string() }),
  }),
})
const envelope = z.object({ data: z.unknown(), errors: z.never().optional() })
const verified = Symbol('GitLab issue note')
export type VerifiedGitlabNote = Readonly<GitlabCandidate> & { readonly [verified]: true }

export async function verifyGitlabNote(
  config: Pick<Config, 'secret'>,
  link: NonNullable<Project['gitlab']>,
  input: GitlabCandidate,
  http: typeof fetch = fetch,
): Promise<VerifiedGitlabNote | undefined> {
  const policy = link.replies
  if (
    !policy?.audienceApproved ||
    input.projectId !== link.projectId ||
    input.projectUrl !== link.projectUrl ||
    !policy.authors.includes(Number(input.authorId)) ||
    !/^[1-9]\d*$/.test(input.objectId) ||
    !/^[1-9]\d*$/.test(input.externalId)
  )
    return
  const url = gitlabGraphql(link.projectUrl)
  const variables = {
    issue: 'gid://gitlab/Issue/' + input.objectId,
    note: 'gid://gitlab/Note/' + input.externalId,
  }
  const reader = 'gid://gitlab/User/' + policy.readerId
  const signal = AbortSignal.timeout(4000)
  let data: unknown
  try {
    const response = await http(url, {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: {
        Authorization: 'Bearer ' + config.secret(policy.token),
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'Cache-Control': 'no-store',
      },
      body: JSON.stringify({ query, variables }),
    })
    const media = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
    if (
      response.status !== 200 ||
      response.redirected ||
      (response.url && response.url !== url) ||
      (media !== 'application/json' && media !== 'application/graphql-response+json')
    ) {
      await response.body?.cancel()
      throw Error()
    }
    const raw: unknown = JSON.parse(await limitedText(response, 32 * 1024))
    signal.throwIfAborted()
    data = envelope.parse(raw).data
    if (!data) throw Error()
  } catch {
    // Neither raw transport errors nor GraphQL error details are suitable for a public webhook.
    throw new Problem(503, 'gitlab_unavailable', '暂时无法核对 GitLab 评论，请稍后重试。')
  }
  const result = proof.safeParse(data)
  if (!result.success) return
  const { note, issue, currentUser } = result.data
  const created = Date.parse(note.createdAt)
  const posted = Date.parse(input.postedAt)
  // GitLab Time serializes to seconds. An untouched note can expose updatedAt as lastEditedAt.
  if (
    currentUser.id !== reader ||
    currentUser.id === note.author.id ||
    note.author.id !== 'gid://gitlab/User/' + input.authorId ||
    note.id !== variables.note ||
    note.noteableId !== Number(input.objectId) ||
    note.project.id !== 'gid://gitlab/Project/' + link.projectId ||
    note.project.fullPath !== new URL(link.projectUrl).pathname.slice(1) ||
    issue.id !== variables.issue ||
    issue.iid !== String(input.issueNumber) ||
    issue.projectId !== link.projectId ||
    (created !== posted && created !== Math.floor(posted / 1000) * 1000) ||
    created !== Date.parse(note.updatedAt) ||
    created !== Date.parse(note.lastEditedAt)
  )
    return
  return Object.freeze({ ...input, [verified]: true as const })
}
