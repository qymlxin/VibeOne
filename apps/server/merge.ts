import { z } from 'zod'
import { publicTarget, type MergeEvidence } from '../../packages/contracts/merge.ts'
import { objectId } from '../../packages/contracts/runner.ts'
import type { Project, Config } from './config.ts'
import { limitedText } from './http.ts'

type Destination = NonNullable<NonNullable<Project['quality']>['merge']>
const repo = z.object({ id: z.int().positive(), html_url: z.string() })
const github = z.object({
  number: z.int(),
  title: z.string(),
  html_url: z.string(),
  merged: z.boolean(),
  state: z.string(),
  merged_at: z.iso.datetime({ offset: true }).nullable(),
  base: z.object({ ref: z.string(), repo }),
  head: z.object({ repo: repo.nullable() }),
  merge_commit_sha: objectId.nullable(),
})
const gitlab = z.object({
  iid: z.int(),
  title: z.string(),
  web_url: z.string(),
  state: z.string(),
  merged_at: z.iso.datetime({ offset: true }).nullable(),
  project_id: z.int(),
  source_project_id: z.int().nullable(),
  target_project_id: z.int(),
  target_branch: z.string(),
  merge_commit_sha: objectId.nullable(),
  squash_commit_sha: objectId.nullable().optional(),
})
export async function readMerge(
  config: Pick<Config, 'secret'>,
  destination: Destination,
  number: number,
  requirement: string,
  commit: string,
  http: typeof fetch = fetch,
): Promise<MergeEvidence> {
  const target = publicTarget(destination)
  const { projectUrl, projectId, branch, provider } = target
  const data = { ...target, number }
  const mismatch = { ...data, state: 'mismatch' } as const
  const missing = { ...data, state: 'unavailable' } as const
  const origin = new URL(projectUrl)
  const prefix = '[' + requirement + ']'
  if (!Number.isSafeInteger(number) || number < 1) return mismatch
  try {
    const key = config.secret(destination.token)
    const headers: Record<string, string> = {
      'User-Agent': 'VibeOne-CI',
      Accept: 'application/json',
    }
    let url: string
    if (provider === 'github') {
      headers.Authorization = 'Bearer ' + key
      headers.Accept = 'application/vnd.github+json'
      url = 'https://api.github.com/repos' + origin.pathname + '/pulls/' + number
    } else {
      headers['PRIVATE-TOKEN'] = key
      url = origin.origin + '/api/v4/projects/' + projectId + '/merge_requests/' + number
    }
    const response = await http(url, {
      method: 'GET',
      signal: AbortSignal.timeout(8000),
      redirect: 'error',
      headers,
    })
    if (!response.ok) {
      await response.body?.cancel()
      return missing
    }
    const json: unknown = JSON.parse(await limitedText(response, 1024 * 1024))
    if (provider === 'github') {
      const change = github.parse(json)
      const canonical = projectUrl + '/pull/' + number
      if (
        change.number !== number ||
        !change.merged ||
        !change.merged_at ||
        change.state !== 'closed' ||
        change.html_url !== canonical ||
        !change.title.startsWith(prefix) ||
        change.base.ref !== branch ||
        change.base.repo.id !== projectId ||
        change.base.repo.html_url !== projectUrl ||
        change.head.repo?.id !== projectId ||
        change.head.repo.html_url !== projectUrl ||
        change.merge_commit_sha !== commit
      )
        return mismatch
      return { ...data, state: 'matched', commit, url: canonical }
    }
    const change = gitlab.parse(json)
    const canonical = projectUrl + '/-/merge_requests/' + number
    if (
      change.iid !== number ||
      !change.merged_at ||
      change.state !== 'merged' ||
      change.web_url !== canonical ||
      !change.title.startsWith(prefix) ||
      change.target_branch !== branch ||
      change.project_id !== projectId ||
      change.source_project_id !== projectId ||
      change.target_project_id !== projectId ||
      (change.merge_commit_sha ?? change.squash_commit_sha) !== commit
    )
      return mismatch
    return { ...data, state: 'matched', commit, url: canonical }
  } catch {
    return missing
  }
}
