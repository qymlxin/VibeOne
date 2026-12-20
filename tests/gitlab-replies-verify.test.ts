import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { Problem } from '../apps/server/errors.ts'
import { gitlabNote } from '../apps/server/gitlab-note.ts'
import { verifyGitlabNote } from '../apps/server/gitlab-verify.ts'
import { labEvents, labKey, labLink, labProof, signedLab } from './gitlab-replies-fixture.ts'

const config = { secret: labKey }
function sample() {
  const { note } = labEvents(Math.floor(Date.now() / 1000) * 1000 + 123)
  const { payload, headers } = signedLab(note)
  const candidate = gitlabNote(Buffer.from(payload), headers, labLink, labKey(labLink.secret))!
  return { candidate, proof: labProof(note) }
}

test('the GitLab check reads only current object metadata at the pinned HTTPS origin', async () => {
  const { candidate, proof } = sample()
  let request: Request | undefined
  const checked = await verifyGitlabNote(config, labLink, candidate, async (url, init) => {
    request = new Request(url, init)
    return Response.json({ data: proof })
  })
  assert.ok(checked)
  assert.ok(Object.isFrozen(checked))
  assert.deepEqual(JSON.parse(JSON.stringify(checked)), candidate)
  assert.ok(request)
  assert.equal(request.url, 'https://code.example:8443/api/graphql')
  assert.equal(request.method, 'POST')
  assert.equal(request.redirect, 'error')
  assert.equal(request.headers.get('authorization'), 'Bearer ' + labKey(labLink.replies.token))
  assert.equal(request.headers.get('content-type'), 'application/json')
  assert.equal(request.headers.get('cache-control'), 'no-store')
  assert.equal(request.headers.has('cookie'), false)
  const raw = await request.text()
  const body = JSON.parse(raw)
  assert.deepEqual(Object.keys(body).sort(), ['query', 'variables'])
  for (const suffix of ['', '.zh-CN']) {
    const guide = readFileSync(
      new URL('../docs/guides/gitlab-replies' + suffix + '.md', import.meta.url),
      'utf8',
    )
    const query = guide.split('```graphql\n')[1]!.split('```')[0]!
    assert.equal(query.replace(/[,\s]/g, ''), body.query.replace(/[,\s]/g, ''))
  }
  assert.deepEqual(body.variables, { issue: proof.issue.id, note: proof.note.id })
  assert.match(body.query, /^query VibeOneVerifyIssueNote\(\$issue: IssueID!, \$note: NoteID!\)/)
  assert.doesNotMatch(
    body.query,
    /\b(?:body|bodyHtml|url|name|username|email|mutation|notes|issues|nodes|edges|description)\b/i,
  )
  for (const key of [
    'lastEditedBy',
    'lastEditedAt',
    'createdAt',
    'updatedAt',
    'confidential',
    'internal',
    'system',
    'imported',
    'active',
    'bot',
    'human',
    'fullPath',
    'noteableId',
  ])
    assert.ok(body.query.includes(key))
  for (const value of [
    candidate.text,
    candidate.author,
    candidate.projectUrl,
    labKey(labLink.replies.token),
  ])
    assert.ok(!raw.includes(value))
})

test('missing or contradictory visibility, identity, edit and membership evidence cannot pass', async () => {
  const { candidate, proof } = sample()
  const attempt = (data: unknown) =>
    verifyGitlabNote(config, labLink, candidate, async () => Response.json({ data }))
  assert.ok(await attempt(proof))
  for (const changes of [
    { currentUser: null },
    { currentUser: { ...proof.currentUser, active: false } },
    { currentUser: { ...proof.currentUser, id: proof.note.author.id } },
    { issue: null },
    { note: null },
  ])
    assert.equal(await attempt({ ...proof, ...changes }), undefined)
  for (const changes of [
    { id: 'gid://gitlab/Issue/21' },
    { iid: '029' },
    { projectId: 1 },
    { confidential: true },
    { confidential: undefined },
  ])
    assert.equal(await attempt({ ...proof, issue: { ...proof.issue, ...changes } }), undefined)
  for (const changes of [
    { id: 'gid://gitlab/Note/814' },
    { noteableType: 'MergeRequest' },
    { noteableId: 2 },
    { internal: true },
    { internal: null },
    { system: true },
    { imported: true },
    { createdAt: '2011-01-01T00:00:00Z' },
    { updatedAt: candidate.postedAt },
    { lastEditedAt: candidate.postedAt },
    { lastEditedBy: { id: proof.note.author.id } },
    { lastEditedBy: undefined },
    { lastEditedAt: null },
    { author: null },
    { project: null },
    { project: { ...proof.note.project, id: 'gid://gitlab/Project/1' } },
    { project: { ...proof.note.project, fullPath: 'team/moved' } },
    ...Object.keys(proof.note).map((k) => ({ [k]: undefined })),
  ])
    assert.equal(await attempt({ ...proof, note: { ...proof.note, ...changes } }), undefined)
  for (const changes of [
    { id: 'gid://gitlab/User/72' },
    { bot: true },
    { human: false },
    { active: false },
    { bot: undefined },
    { human: undefined },
    { active: undefined },
  ])
    assert.equal(
      await attempt({
        ...proof,
        note: { ...proof.note, author: { ...proof.note.author, ...changes } },
      }),
      undefined,
    )
})

test('a forged candidate or disabled policy cannot direct the verifier to an alternate origin', async () => {
  const { candidate } = sample()
  let calls = 0
  const never = async () => {
    calls++
    throw Error()
  }
  for (const patch of [
    { projectId: 43 },
    { projectUrl: 'https://untrusted.example/shop/orders' },
    { objectId: '1) { body }' },
    { externalId: '?x=1' },
    { authorId: '61' },
    { authorId: '500' },
  ])
    assert.equal(
      await verifyGitlabNote(config, labLink, { ...candidate, ...patch }, never),
      undefined,
    )
  assert.equal(
    await verifyGitlabNote(config, { ...labLink, replies: undefined }, candidate, never),
    undefined,
  )
  assert.equal(calls, 0)
})

function generic(error: unknown) {
  assert.ok(error instanceof Problem)
  assert.equal(error.statusCode, 503)
  assert.equal(error.code, 'gitlab_unavailable')
  assert.doesNotMatch(error.message, /test-only|provider-private|https:|Token/)
  return true
}
test('a wrong response, redirect, partial error or excessive body returns one generic error without retries', async () => {
  const { candidate, proof } = sample()
  const marker = 'provider-private ' + labKey(labLink.replies.token)
  const bad = [
    () => Response.redirect('https://untrusted.example', 302),
    () => Object.defineProperty(Response.json({ data: proof }), 'redirected', { value: true }),
    () =>
      Object.defineProperty(Response.json({ data: proof }), 'url', {
        value: 'https://untrusted.example/api/graphql',
      }),
    () => Response.json({ data: proof }, { status: 206 }),
    () => Response.json({ data: proof }, { headers: { 'Content-Type': 'text/html' } }),
    () => Response.json({ data: proof }, { headers: { 'Content-Length': '32769' } }),
    () => Response.json({ data: proof, extra: ' '.repeat(32769) }),
    () => Response.json({ data: proof, errors: [{ message: marker }] }),
    () => Response.json({ errors: [{ message: marker }] }),
    () => Response.json({ data: null }),
    () => new Response(marker, { headers: { 'Content-Type': 'application/json' } }),
    () => new Response(marker, { status: 401 }),
    () => new Response(marker, { status: 500 }),
    () => {
      throw Error(marker)
    },
  ]
  let calls = 0
  for (const failure of bad)
    await assert.rejects(
      verifyGitlabNote(config, labLink, candidate, async () => {
        calls++
        return failure()
      }),
      generic,
    )
  assert.equal(calls, bad.length)
})

test('the GitLab query has a four-second abort signal', async () => {
  const { candidate } = sample()
  let aborted = false
  await assert.rejects(
    verifyGitlabNote(
      config,
      labLink,
      candidate,
      async (_url, init) =>
        new Promise((_resolve, reject) => {
          assert.ok(init?.signal)
          const deadline = setTimeout(() => reject(Error('deadline missed')), 6000)
          init.signal.addEventListener(
            'abort',
            () => {
              clearTimeout(deadline)
              aborted = true
              reject(init.signal?.reason)
            },
            { once: true },
          )
        }),
    ),
    generic,
  )
  assert.equal(aborted, true)
})
