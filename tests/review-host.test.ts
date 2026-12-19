import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { reviewHost } from '../scripts/review-host.ts'
import { type VerifiedReview } from '../packages/contracts/review.ts'
import { proposal } from '../scripts/review-remote.ts'
import { reviewFiles } from './review-fixture.ts'

function forge(t: TestContext, provider: 'github' | 'gitlab') {
  const github = provider === 'github'
  const base = 'a'.repeat(40),
    commit = 'c'.repeat(40),
    source = 'review/SHOP-1',
    tree = 'b'.repeat(40)
  const host = mkdtempSync(join(tmpdir(), 'vibeone-publisher-'))
  t.after(() => rmSync(host, { recursive: true, force: true }))
  const token = 'test-credential-for-' + provider
  const projectUrl = github
    ? 'https://github.com/Example/orders'
    : 'https://git.example/group/team/orders'
  const target = { provider, projectUrl, projectId: 88, branch: 'release/2026.12' }
  const review: VerifiedReview = {
    ticket: { format: 1, requirement: 'SHOP-1', target, checkpoint: { base, tree, files: 2 } },
    source,
    commit,
    patch: 'd'.repeat(64),
  }
  const body = proposal(review)
  const repo = github ? { id: 88, html_url: projectUrl } : { id: 88, web_url: projectUrl }
  const path = github ? '/pulls' : '/merge_requests'
  const api = github
    ? 'https://api.github.com/repos/Example/orders'
    : 'https://git.example/api/v4/projects/88'
  const url = projectUrl + (github ? '/pull/7' : '/-/merge_requests/7')
  writeFileSync(join(host, 'publisher.token'), token + '\n', { mode: 0o600 })
  writeFileSync(join(host, 'target.json'), JSON.stringify(target))
  const request = github
    ? {
        number: 7,
        html_url: url,
        state: 'open',
        draft: true,
        merged_at: null,
        title: body.title,
        base: { ref: target.branch, sha: base, repo },
        head: { ref: source, sha: commit, repo },
      }
    : {
        iid: 7,
        web_url: url,
        project_id: 88,
        source_project_id: 88,
        target_project_id: 88,
        sha: commit,
        source_branch: source,
        target_branch: target.branch,
        title: body.title,
        state: 'opened',
        draft: true,
      }
  const state = {
    changes: [] as unknown[],
    base,
    commit,
    posted: 0,
    calls: 0,
    loss: false,
    drift: false,
    failed: false,
    project: 88,
    response: request as unknown,
  }
  const records = () => readdirSync(host).filter((s) => /^attempt-|^receipt-/.test(s))
  const http: typeof fetch = async (input, options) => {
    state.calls++
    assert.equal(options?.redirect, 'error')
    assert.ok(options?.signal)
    const headers = new Headers(options.headers)
    assert.equal(
      headers.get(github ? 'authorization' : 'private-token'),
      github ? 'Bearer ' + token : token,
    )
    assert.equal(headers.has(github ? 'private-token' : 'authorization'), false)
    assert.ok(String(input).startsWith(api))
    assert.ok(!String(input).includes(token))
    const route = String(input).slice(api.length)
    if (options.method === 'POST') {
      assert.equal(route, path)
      assert.deepEqual(JSON.parse(String(options.body)), body)
      assert.equal(records().length, 1)
      state.posted++
      if (state.loss) throw Error('simulated dropped response ' + token)
      if (state.drift) state.commit = tree
      state.changes = [request]
      return Response.json(state.response, { status: 201 })
    }
    assert.equal(options.method, 'GET')
    if (state.failed) return new Response(null, { status: 403 })
    if (route === '') return Response.json({ ...repo, id: state.project })
    if (route === path + '/7') return Response.json(request)
    if (route.startsWith(path + '?')) {
      const params = new URL(String(input)).searchParams
      assert.equal(
        params.get(github ? 'head' : 'source_branch'),
        github ? 'Example:' + source : source,
      )
      assert.equal(params.get('state'), 'all')
      return Response.json(state.changes)
    }
    const name = route.endsWith(encodeURIComponent(source)) ? source : target.branch
    assert.equal(
      route,
      (github ? '/branches/' : '/repository/branches/') + encodeURIComponent(name),
    )
    const sha = name === source ? state.commit : state.base
    return Response.json({ name, commit: github ? { sha } : { id: sha } })
  }
  const receipt = { number: 7, url, state: 'draft' }
  const publisher = reviewHost(host, source, http)
  const ready = async () => {
    const plan = await publisher.plan(review)
    assert.equal(plan.status, 'ready')
    assert.deepEqual(plan.payload, body)
    assert.doesNotMatch(JSON.stringify(plan), /test-credential/)
    return plan.approval
  }
  return { host, publisher, review, request, receipt, ready, state, http, records }
}

for (const provider of ['github', 'gitlab'] as const) {
  test(
    provider + ' publishes one confirmed draft and re-reads exact project and branch identities',
    async (t) => {
      const { host, review, state, ready, receipt, publisher, records, http } = forge(t, provider)
      const approval = await ready()
      assert.equal(state.posted, 0)
      const calls = state.calls
      await assert.rejects(publisher.open(review, '0'.repeat(64)), /Approval/)
      assert.equal(state.calls, calls)
      assert.deepEqual(
        proposal(review),
        provider === 'github'
          ? {
              draft: true,
              base: 'release/2026.12',
              head: review.source,
              title: '[SHOP-1] Review changes',
            }
          : {
              title: 'Draft: [SHOP-1] Review changes',
              source_branch: review.source,
              target_branch: 'release/2026.12',
            },
      )
      assert.deepEqual(await publisher.open(review, approval), { status: 'created', receipt })
      assert.deepEqual(await reviewHost(host, review.source, http).inspect(), {
        status: 'reconciled',
        receipt,
      })
      await assert.rejects(publisher.open(review, approval), /already recorded/)
      assert.equal(state.posted, 1)
      assert.equal(records().length, 2)
      for (const file of records()) {
        assert.equal(statSync(join(host, file)).mode & 0o077, 0)
        assert.doesNotMatch(readFileSync(join(host, file), 'utf8'), /test-credential|private-token/)
      }
    },
  )
  test(
    provider + ' rejects substituted destinations, moved tips and foreign requests without posting',
    async (t) => {
      const { review, state, ready, publisher, records, request, receipt } = forge(t, provider)
      const altered = structuredClone(review)
      altered.ticket.target.projectUrl =
        provider === 'github'
          ? 'https://github.com/other/repo'
          : 'https://git.other.example/group/orders'
      await assert.rejects(publisher.plan(altered), /independent review host/)
      assert.equal(state.calls, 0)
      const confirmation = await ready()
      state.failed = true
      await assert.rejects(publisher.open(review, confirmation), /forge response/)
      state.failed = false
      state.project = 90
      await assert.rejects(publisher.open(review, confirmation), /identity/)
      state.project = 88
      state.commit = review.ticket.checkpoint.base
      await assert.rejects(publisher.open(review, confirmation), /remote branch/)
      state.commit = review.commit
      state.base = review.commit
      await assert.rejects(publisher.open(review, confirmation), /remote branch/)
      state.base = review.ticket.checkpoint.base
      state.changes = [request]
      assert.deepEqual(await publisher.open(review, confirmation), { status: 'existing', receipt })
      for (const patch of [
        { title: '[SHOP-2] Other' },
        provider === 'github'
          ? { html_url: 'https://github.com/untrusted/path' }
          : { source_project_id: 99 },
      ]) {
        state.changes = [{ ...request, ...patch }]
        await assert.rejects(publisher.plan(review), /did not match/)
      }
      state.changes = [request, request]
      await assert.rejects(publisher.plan(review), /More than one/)
      assert.equal(state.posted, 0)
      assert.equal(records().length, 0)
    },
  )
  test(
    provider + ' preserves uncertain outcomes across concurrent clients and restart',
    async (t) => {
      const { publisher, review, ready, state, host, http, records, request, receipt } = forge(
        t,
        provider,
      )
      const approval = await ready()
      state.loss = true
      const second = reviewHost(host, review.source, http)
      const results = await Promise.allSettled([
        publisher.open(review, approval),
        second.open(review, approval),
      ])
      assert.ok(
        results.every(
          (x) => x.status === 'rejected' && !String(x.reason).includes('test-credential'),
        ),
      )
      assert.equal(state.posted, 1)
      assert.equal(records().length, 1)
      assert.deepEqual(await second.inspect(), { status: 'unresolved' })
      await assert.rejects(second.open(review, approval), /already recorded/)
      state.changes = [request]
      assert.deepEqual(await second.inspect(), { status: 'reconciled', receipt })
      assert.equal(records().length, 2)
      assert.equal(state.posted, 1)
    },
  )
  for (const mode of ['drift', 'invalid'] as const)
    test(provider + ' holds an attempt after ' + mode + ' during creation', async (t) => {
      const { review, state, ready, publisher, records, request } = forge(t, provider)
      const approval = await ready()
      if (mode === 'drift') state.drift = true
      else state.response = { ...request, draft: false }
      await assert.rejects(publisher.open(review, approval), /uncertain/)
      assert.equal(state.posted, 1)
      assert.equal(records().length, 1)
      await assert.rejects(publisher.open(review, approval), /already recorded/)
    })
}
test('the CLI checks a real export without credentials and rejects a host in the review clone', (t) => {
  const { inputs, commit } = reviewFiles(t)
  const args = [
    '--experimental-strip-types',
    'scripts/review.ts',
    'check',
    ...Object.entries(inputs).flatMap(([k, v]) => ['--' + k, v]),
  ]
  const run = (input: string[]) =>
    execFileSync(process.execPath, input, {
      encoding: 'utf8',
      stdio: 'pipe',
      env: { PATH: process.env.PATH },
    })
  const checked = JSON.parse(run(args))
  assert.equal(checked.review.commit, commit)
  const unsafe = join(inputs.repo, 'private')
  mkdirSync(unsafe)
  const remote = [...args, '--host', unsafe]
  remote[2] = 'plan'
  assert.throws(() => run(remote), /Keep publisher credentials outside/)
})
