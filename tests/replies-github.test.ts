import { test } from 'node:test'
import assert from 'node:assert/strict'
import { commentCreated, githubLink, issueOpened, replyFixture } from './replies-fixture.ts'
import { commitTickets, previewTickets } from '../apps/server/ticket-imports.ts'
import { sampleBrief, testKey } from './fixtures.ts'
import { triage } from '../apps/server/intake.ts'

test('verified replies require a prior immutable issue and stay independent of feedback and ordinary intake', async (t) => {
  const { store, original, reply, hook, outbound } = await replyFixture(t)
  assert.deepEqual((await reply()).json(), { ignored: true })
  assert.equal(store.count('ONE', 'intake'), 0)
  const source = await original()
  assert.equal(source.statusCode, 200, source.body)
  const id = source.json().id
  assert.equal(store.get('ONE', 'replyThread', id).objectId, '4332')
  assert.equal(store.count('ONE', 'replyAddress'), 0)
  const deliveries = store.count('ONE', 'delivery')
  const first = await reply()
  assert.equal(first.statusCode, 200, first.body)
  assert.equal(first.json().duplicate, false)
  const replay = await hook({
    ...commentCreated,
    comment: { ...commentCreated.comment, body: 'Changed private text' },
  })
  assert.deepEqual(replay.json(), { id: first.json().id, duplicate: true })
  const later = await hook({
    ...commentCreated,
    comment: { ...commentCreated.comment, id: 134, created_at: '2026-12-01T00:00:00Z' },
  })
  assert.equal(later.json().duplicate, false)
  const stored = store.get('ONE', 'sourceReply', first.json().id)
  assert.equal(stored.resource, id)
  assert.equal(stored.text, commentCreated.comment.body)
  assert.equal(stored.version, 1)
  assert.equal(stored.status, 'pending')
  assert.equal(store.count('ONE', 'sourceReply'), 2)
  assert.equal(store.count('ONE', 'delivery'), deliveries)
  assert.equal(store.count('ONE', 'intake'), 1)
  assert.equal(store.count('ONE', 'requirement'), 0)
  assert.equal(store.count('ONE', 'run'), 0)
  assert.equal(store.count('ONE', 'feedback'), 0)
  assert.doesNotMatch(JSON.stringify(store.history('ONE')), /Private reply|support-person/)
  assert.equal(outbound(), 0)
})

test('signatures, scope, bots and pull requests are filtered before any reply can be used', async (t) => {
  const { store, hook, original, reply, project } = await replyFixture(t)
  const c = commentCreated
  await original()
  assert.equal((await hook(c, 'issue_comment', 'ONE', 'OTHER')).statusCode, 401)
  for (const repository of [
    { ...c.repository, id: 777 },
    { ...c.repository, full_name: 'wrong/repo' },
  ]) {
    assert.equal((await hook({ ...c, repository })).statusCode, 403)
    assert.equal((await hook({ ...issueOpened, repository }, 'issues')).statusCode, 403)
  }
  for (const payload of [
    { ...c, action: 'edited' },
    { ...c, action: 'deleted' },
    { ...c, issue: { ...c.issue, pull_request: { url: 'https://example.invalid' } } },
    { ...c, issue: { ...c.issue, id: c.issue.id + 1 } },
    { ...c, issue: { ...c.issue, number: c.issue.number + 1 } },
    { ...c, sender: { ...c.sender, id: 101 } },
    { ...c, comment: { ...c.comment, performed_via_github_app: { id: 44 } } },
    {
      ...c,
      comment: { ...c.comment, issue_url: 'https://api.github.com/repos/org/repo/issues/999' },
    },
    { ...c, comment: { ...c.comment, body: ' 【VibeOne · ONE-42】已收到您的反馈。' } },
  ])
    assert.deepEqual((await hook(payload)).json(), { ignored: true })
  for (const overrides of [
    { id: 300 },
    { id: 99 },
    { type: 'Bot' },
    { login: 'automation[bot]' },
  ]) {
    const user = { ...c.sender, ...overrides }
    assert.deepEqual((await hook({ ...c, sender: user, comment: { ...c.comment, user } })).json(), {
      ignored: true,
    })
  }
  const tooLong = await hook({ ...c, comment: { ...c.comment, body: 'x'.repeat(12001) } })
  assert.equal(tooLong.statusCode, 400)
  assert.equal(store.count('ONE', 'sourceReply'), 0)
  project.github!.replies = undefined
  assert.deepEqual((await reply()).json(), { ignored: true })
  assert.equal((await hook(c, 'issue_comment', 'ONE', 'OTHER')).statusCode, 401)
})

test('routing and deduplication include the project, original ticket and repository identity', async (t) => {
  const { store, hook, original, reply } = await replyFixture(t)
  await original()
  const first = (await reply()).json()
  assert.equal((await hook(commentCreated, 'issue_comment', 'TWO', 'GITHUB_KEY')).statusCode, 401)
  assert.deepEqual((await reply(135, 'TWO')).json(), { ignored: true })
  await original('TWO')
  const second = (await reply(135, 'TWO')).json()
  assert.notEqual(second.id, first.id)
  assert.equal(store.find('TWO', 'sourceReply', first.id), undefined)
  const other = { ...issueOpened.issue, id: 888, number: 44 }
  await hook({ ...issueOpened, issue: other }, 'issues')
  const clash = await hook({
    ...commentCreated,
    issue: other,
    comment: {
      ...commentCreated.comment,
      issue_url: 'https://api.github.com/repos/org/repo/issues/44',
    },
  })
  assert.equal(clash.statusCode, 409)
  await hook(
    { ...issueOpened, action: 'reopened', issue: { ...issueOpened.issue, id: 888 } },
    'issues',
  )
  assert.deepEqual(
    (await hook({ ...commentCreated, issue: { ...issueOpened.issue, id: 888 } })).json(),
    { ignored: true },
  )
  assert.equal(store.count('ONE', 'sourceReply'), 1)
  assert.equal(store.count('TWO', 'sourceReply'), 1)
})

test('CSV tickets, pre-activation originals and dismissed items cannot acquire a reply route', async (t) => {
  const { store, project, hook, original, reply, ctx } = await replyFixture(t)
  const rows = [{ line: 2, system: 'github', ticket: 'org/repo#28', body: 'CSV source' }]
  const preview = previewTickets(ctx, { rows })
  assert.ok(preview.token)
  store.atomic(() => commitTickets(ctx, { type: 'import.tickets', rows, token: preview.token! }))
  assert.deepEqual((await reply()).json(), { ignored: true })
  project.github!.replies = undefined
  await original()
  project.github!.replies = githubLink.replies
  await hook({ ...issueOpened, action: 'reopened' }, 'issues')
  assert.deepEqual((await reply()).json(), { ignored: true })
  const ext = { ...issueOpened.issue, id: 999, number: 45 }
  const item = (await hook({ ...issueOpened, issue: ext }, 'issues')).json()
  store.atomic(() => triage(ctx, { type: 'intake.dismiss', items: [item.id], reason: 'No action' }))
  const event = {
    ...commentCreated,
    issue: ext,
    comment: {
      ...commentCreated.comment,
      issue_url: 'https://api.github.com/repos/org/repo/issues/45',
    },
  }
  assert.deepEqual((await hook(event)).json(), { ignored: true })
  assert.equal(store.count('ONE', 'sourceReply'), 0)
})

test('a manually confirmed clarification cannot echo or make an inbound response send again', async (t) => {
  const methods: string[] = []
  let posted = ''
  const issueURL = 'https://api.github.com/repos/org/repo/issues/28'
  const { store, app, original, ctx, hook, reply } = await replyFixture(t, {
    patch: { github: { ...githubLink, feedback: { token: 'GITHUB_FEEDBACK' } } },
    feedbackHttp: async (url, init) => {
      methods.push(String(init?.method))
      if (String(url) === issueURL && init?.method === 'GET')
        return Response.json({
          id: issueOpened.issue.id,
          number: 28,
          html_url: 'https://github.com/org/repo/issues/28',
          locked: false,
        })
      if (String(url) === issueURL + '/comments' && init?.method === 'POST') {
        posted = JSON.parse(String(init.body)).body
        return Response.json({ id: 135, issue_url: issueURL })
      }
      throw Error('Unexpected request')
    },
  })
  const source = (await original()).json().id
  const { id } = store.atomic(() =>
    triage(ctx, { type: 'requirement.create', value: sampleBrief, items: [source] }),
  )
  const url = '/api/projects/ONE/requirements/' + id + '/feedback'
  const headers = { host: 'work.example', authorization: 'Bearer ' + testKey('USER_PRODUCT') }
  const before = (await app.inject({ url, headers })).json()
  const scenario = before.targets[0].options.find((o: { topic: string }) => o.topic === 'scenario')
  assert.equal(methods.length, 0)
  const execute = () =>
    app.inject({
      url,
      headers,
      method: 'POST',
      payload: { action: 'send', source, topic: 'scenario', review: scenario.review },
    })
  const response = await execute()
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(response.json().state, 'accepted')
  assert.equal(posted, scenario.message)
  assert.equal(store.count('ONE', 'sourceReply'), 0)
  const service = { login: 'customer-account', type: 'User', id: 99 }
  const echo = (sender: typeof service, body: string) =>
    hook({
      ...commentCreated,
      sender,
      comment: { ...commentCreated.comment, user: sender, body },
    })
  assert.deepEqual((await echo(service, posted)).json(), { ignored: true })
  assert.deepEqual((await echo(service, 'Unrelated follow-up')).json(), { ignored: true })
  assert.deepEqual((await echo(commentCreated.sender, '  ' + posted)).json(), { ignored: true })
  assert.equal(store.count('ONE', 'sourceReply'), 0)
  assert.equal((await reply(136)).json().duplicate, false)
  assert.equal((await reply(136)).json().duplicate, true)
  assert.equal((await execute()).statusCode, 409)
  const refreshed = await app.inject({ url, headers })
  assert.equal(refreshed.json().history.length, 1)
  assert.doesNotMatch(refreshed.body, /support-person|Private reply/)
  assert.deepEqual(methods, ['GET', 'POST'])
  assert.equal(store.count('ONE', 'sourceReply', 'pending'), 1)
  assert.equal(store.count('ONE', 'feedback'), 1)
  assert.equal(store.count('ONE', 'run'), 0)
  assert.equal(store.count('ONE', 'intakeDraft'), 0)
})
