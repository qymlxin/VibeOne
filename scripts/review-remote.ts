import { z } from 'zod'
import { limitedText } from '../packages/contracts/http.ts'
import type { VerifiedReview } from '../packages/contracts/review.ts'
import { ensure, ReviewError } from './review-local.ts'

export function proposal(review: VerifiedReview) {
  const {
    ticket: { target, requirement },
    source,
  } = review
  const title = '[' + requirement + '] Review changes'
  return target.provider === 'github'
    ? { title, base: target.branch, head: source, draft: true as const }
    : { title: 'Draft: ' + title, source_branch: source, target_branch: target.branch }
}
export interface RemoteReceipt {
  number: number
  url: string
  state: 'open' | 'draft' | 'closed' | 'merged'
}
const invalid = 'Request did not match the reviewed project, requirement, branches or commit'
const id = z.int().positive()
const repo = z.object({ id, html_url: z.string() })
const branch = z.object({ ref: z.string(), sha: z.string(), repo })
const pull = z.object({
  number: id,
  title: z.string(),
  html_url: z.string(),
  base: branch,
  head: branch,
  draft: z.boolean(),
  state: z.enum(['open', 'closed']),
  merged_at: z.string().nullable(),
})
const merge = z.object({
  iid: id,
  title: z.string(),
  web_url: z.string(),
  project_id: id,
  source_project_id: id,
  target_project_id: id,
  state: z.enum(['opened', 'closed', 'merged']),
  draft: z.boolean(),
  sha: z.string(),
  source_branch: z.string(),
  target_branch: z.string(),
})
function receipt(review: VerifiedReview, raw: unknown, created: boolean): RemoteReceipt {
  const {
    ticket: { target, requirement, checkpoint },
    source,
    commit,
  } = review
  const { projectUrl, projectId } = target
  const title = (value: string) =>
    created
      ? value === proposal(review).title
      : value.replace(/^Draft: /, '').startsWith('[' + requirement + ']')
  if (target.provider === 'github') {
    const change = pull.parse(raw)
    const url = projectUrl + '/pull/' + change.number
    const state =
      change.state === 'closed'
        ? change.merged_at
          ? 'merged'
          : 'closed'
        : change.draft
          ? 'draft'
          : 'open'
    ensure(
      change.html_url === url &&
        title(change.title) &&
        [change.base, change.head].every(
          (side) => side.repo.id === projectId && side.repo.html_url === projectUrl,
        ) &&
        change.head.ref === source &&
        change.head.sha === commit &&
        change.base.ref === target.branch &&
        (!created ||
          (change.base.sha === checkpoint.base && state === 'draft' && !change.merged_at)),
      invalid,
    )
    return { number: change.number, url, state }
  }
  const change = merge.parse(raw)
  const url = projectUrl + '/-/merge_requests/' + change.iid
  const state = change.state === 'opened' ? (change.draft ? 'draft' : 'open') : change.state
  ensure(
    change.web_url === url &&
      title(change.title) &&
      [change.project_id, change.source_project_id, change.target_project_id].every(
        (i) => i === projectId,
      ) &&
      change.source_branch === source &&
      change.target_branch === target.branch &&
      change.sha === commit &&
      (!created || state === 'draft'),
    invalid,
  )
  return { number: change.iid, url, state }
}
// The caller first pins every destination field against private host configuration.
export function reviewRemote(review: VerifiedReview, token: string, http: typeof fetch) {
  const {
    ticket: { target, checkpoint },
    source,
    commit,
  } = review
  const { projectUrl, projectId, provider } = target
  const project = new URL(projectUrl)
  const github = provider === 'github'
  const api = github
    ? 'https://api.github.com/repos' + project.pathname
    : project.origin + '/api/v4/projects/' + projectId
  const requests = github ? '/pulls' : '/merge_requests'
  const auth: Record<string, string> = github
    ? { authorization: 'Bearer ' + token, accept: 'application/vnd.github+json' }
    : { 'private-token': token, accept: 'application/json' }
  async function send(path: string, create = false): Promise<unknown> {
    const method = create ? 'POST' : 'GET'
    try {
      const res = await http(api + path, {
        method,
        headers: {
          ...auth,
          'user-agent': 'VibeOne-Review',
          'cache-control': 'no-cache',
          ...(create ? { 'content-type': 'application/json' } : {}),
        },
        ...(create ? { body: JSON.stringify(proposal(review)) } : {}),
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      })
      if (
        res.status !== (create ? 201 : 200) ||
        res.headers.get('x-next-page') ||
        /rel="?next/i.test(res.headers.get('link') || '')
      ) {
        await res.body?.cancel()
        throw new Error()
      }
      return JSON.parse(await limitedText(res))
    } catch {
      throw new ReviewError(
        'Could not verify the forge response. Check access, target and connectivity',
      )
    }
  }
  async function verifyProject() {
    const raw = await send('')
    const project = github ? repo.parse(raw) : z.object({ id, web_url: z.string() }).parse(raw)
    ensure(
      project.id === projectId &&
        ('html_url' in project ? project.html_url : project.web_url) === projectUrl,
      'Remote project identity mismatch',
    )
  }
  async function checkBranch(name: string, expected: string) {
    const path = (github ? '/branches/' : '/repository/branches/') + encodeURIComponent(name)
    const raw = z
      .object({
        name: z.string(),
        commit: z.object({ sha: z.string().optional(), id: z.string().optional() }),
      })
      .parse(await send(path))
    ensure(
      raw.name === name && (github ? raw.commit.sha : raw.commit.id) === expected,
      'A remote branch does not match the reviewed commit',
    )
  }
  async function checkTips() {
    await checkBranch(target.branch, checkpoint.base)
    await checkBranch(source, commit)
  }
  async function find() {
    const params = new URLSearchParams({
      state: 'all',
      per_page: '2',
      ...(github
        ? { head: project.pathname.split('/')[1] + ':' + source }
        : { source_branch: source, scope: 'all' }),
    })
    const matches = z.array(z.unknown()).parse(await send(requests + '?' + params))
    ensure(
      matches.length <= 1,
      'More than one request uses this branch. Inspect it directly on the forge',
    )
    return matches.length ? receipt(review, matches[0], false) : undefined
  }
  async function create() {
    const created = receipt(review, await send(requests, true), true)
    // Draft creation APIs accept a branch name, not an expected head SHA.
    const confirmed = receipt(review, await send(requests + '/' + created.number), true)
    ensure(confirmed.number === created.number, invalid)
    await verifyProject()
    await checkTips()
    return confirmed
  }
  return { verifyProject, checkTips, find, create }
}
