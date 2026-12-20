import assert from 'node:assert/strict'
import test from 'node:test'
import { readMerge } from '../apps/server/merge.ts'
import { testKey as secret } from './fixtures.ts'

const target = {
  provider: 'github',
  token: 'MERGE_READ',
  projectUrl: 'https://github.com/Example/orders',
  projectId: 315,
  branch: 'main',
} as const
const lab = {
  ...target,
  provider: 'gitlab',
  projectUrl: 'https://code.example:8443/group/team/orders',
} as const
const repo = { id: 315, html_url: target.projectUrl }
const commit = 'a'.repeat(40)
const common = {
  merged_at: '2026-11-18T19:21:15.000Z',
  title: '[ONE-1] Private contents',
  merge_commit_sha: commit,
}
const pr = {
  ...common,
  number: 37,
  html_url: target.projectUrl + '/pull/37',
  merged: true,
  state: 'closed',
  head: { repo },
  base: { ref: 'main', repo },
}
const mr = {
  ...common,
  iid: 37,
  web_url: lab.projectUrl + '/-/merge_requests/37',
  state: 'merged',
  project_id: 315,
  source_project_id: 315,
  target_project_id: 315,
  target_branch: 'main',
}
async function check(p: typeof target | typeof lab, body: object) {
  let request: Request | undefined
  const result = await readMerge({ secret }, p, 37, 'ONE-1', commit, async (url, init) => {
    request = new Request(url, init)
    return Response.json(body)
  })
  assert.ok(request)
  assert.equal(request.redirect, 'error')
  assert.equal(request.method, 'GET')
  const github = p.provider === 'github'
  assert.equal(
    request.url,
    github
      ? 'https://api.github.com/repos/Example/orders/pulls/37'
      : 'https://code.example:8443/api/v4/projects/315/merge_requests/37',
  )
  assert.equal(request.headers.get('authorization'), github ? 'Bearer ' + secret(p.token) : null)
  assert.equal(request.headers.get('private-token'), github ? null : secret(p.token))
  assert.doesNotMatch(JSON.stringify(result), /Private contents|MERGE_READ|test-only/)
  if (result.state !== 'matched') assert.ok(!('url' in result))
  return result.state
}
test('only a merged GitHub pull request with exact identity, title prefix, branch and final commit matches', async () => {
  assert.equal(await check(target, pr), 'matched')
  for (const change of [
    { title: '[ONE-11] Private contents' },
    { state: 'open' },
    { merged: false },
    { merged_at: null },
    { merge_commit_sha: null },
    { number: 36 },
    { head: { repo: null } },
    { head: { repo: { ...repo, id: 123 } } },
    { base: { ref: 'fork', repo } },
    { html_url: 'https://fork.example' },
    { merge_commit_sha: 'b'.repeat(40) },
  ])
    assert.equal(await check(target, { ...pr, ...change }), 'mismatch')
})
test('GitLab requires the same source and destination project, preferring the final merge over an intermediate squash', async () => {
  assert.equal(await check(lab, mr), 'matched')
  assert.equal(
    await check(lab, { ...mr, merge_commit_sha: null, squash_commit_sha: commit }),
    'matched',
  )
  for (const change of [
    { project_id: 1 },
    { target_project_id: 316 },
    { source_project_id: 2 },
    { target_branch: 'staging' },
    { state: 'closed' },
    { merged_at: null },
    { merge_commit_sha: null, sha: commit },
    { merge_commit_sha: 'f'.repeat(40), squash_commit_sha: commit },
    { iid: 11 },
    { title: '[ONE-9] unrelated' },
    { web_url: 'https://code.example/elsewhere' },
  ])
    assert.equal(await check(lab, { ...mr, ...change }), 'mismatch')
})
test('failed, malformed and oversized responses never leak or pass', async () => {
  for (const response of [
    () => Response.json({}),
    () => Response.json(pr, { status: 401 }),
    () => new Response('x'.repeat(1024 * 1024 + 1)),
    () => {
      throw Error(secret('MERGE_READ'))
    },
  ]) {
    const result = await readMerge({ secret }, target, 37, 'ONE-1', commit, async () => response())
    assert.equal(result.state, 'unavailable')
    assert.doesNotMatch(JSON.stringify(result), /MERGE_READ/)
  }
})
