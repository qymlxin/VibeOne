import { test, type TestContext } from 'node:test'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { executeCommand } from '../apps/server/commands.ts'
import { Runs } from '../apps/server/runs.ts'
import { replyPage } from '../packages/contracts/reply-page.ts'
import { replyFixture, commentCreated, issueOpened } from './replies-fixture.ts'
import { sampleBrief, testKey } from './fixtures.ts'

async function setup(t: TestContext) {
  const data = await replyFixture(t)
  const { store, ctx, app } = data
  const runs = new Runs(store)
  const apply = (action: unknown) => executeCommand(ctx, runs, randomUUID(), action)
  const request = (path: string, role = 'PRODUCT', p = 'ONE') =>
    app.inject({
      url: '/api/projects/' + p + '/' + path,
      headers: {
        host: 'work.example',
        ...(role && { authorization: 'Bearer ' + testKey('USER_' + role) }),
      },
    })
  const read = (q = '', role = 'PRODUCT', p = 'ONE') => request('source-replies' + q, role, p)
  const rows = async (q = '', role = 'PRODUCT', p = 'ONE') => {
    const result = await read(q, role, p)
    assert.equal(result.statusCode, 200, result.body)
    return replyPage.parse(result.json())
  }
  return { ...data, read, rows, request, apply, runs }
}

test('replies and counts require a project product role, stay private and have bounded paging', async (t) => {
  const { store, original, reply, request, read, rows, outbound } = await setup(t)
  assert.equal((await request('workspace')).json().sourceReplies, 0)
  await original()
  const ids: string[] = []
  for (let i = 1; i <= 11; i++) ids.push((await reply(i)).json().id)
  const before = store.history('ONE')
  assert.equal((await read('', '')).statusCode, 401)
  for (const role of ['REVIEWER', 'VIEWER', 'OPERATOR', 'DEVELOPER']) {
    assert.equal((await read('', role)).statusCode, 403)
    const workspace = await request('workspace', role)
    assert.equal(workspace.statusCode, 200)
    assert.equal('sourceReplies' in workspace.json(), false)
    assert.doesNotMatch(workspace.body, /Private reply/)
  }
  for (const q of [
    '?offset=3',
    '?offset=-10',
    '?offset=1000010',
    '?offset=1e1',
    '?offset=10&offset=20',
    '?status=all',
    '?project=TWO',
    '?requirement=../x',
    '?limit=999',
    '?requirement=',
  ]) {
    assert.equal((await read(q)).statusCode, 400, q)
  }
  assert.equal((await read('?requirement=TWO-21')).statusCode, 404)
  assert.equal((await request('queue?kind=sourceReply')).statusCode, 400)
  assert.equal((await request('workspace')).json().sourceReplies, 11)
  const page1 = await read()
  assert.equal(page1.headers['cache-control'], 'no-store')
  assert.doesNotMatch(
    page1.body,
    /authorId|repositoryId|authority|externalId|resource|GITHUB_KEY|replyThread|intakeId/,
  )
  const a = replyPage.parse(page1.json())
  const b = await rows('?offset=10&status=pending', 'ADMIN')
  assert.equal(a.more, true)
  assert.equal(b.more, false)
  assert.equal(a.items.length, 10)
  assert.deepEqual(
    [...a.items, ...b.items].map(({ id }) => id),
    ids.reverse(),
  )
  assert.deepEqual(a.items[0], {
    id: ids[0],
    version: 1,
    provider: 'github',
    postedAt: '2026-12-09T14:12:01.000Z',
    text: commentCreated.comment.body,
    source: 'org/repo #28',
    author: 'support-person',
    original: 'Business request\n\nPublic question',
    url: 'https://github.com/org/repo/issues/28#issuecomment-11',
    mode: 'unlinked',
    questions: [],
  })
  assert.deepEqual(await rows('?status=reviewed'), { items: [], more: false })
  assert.deepEqual(await rows('', 'PRODUCT', 'TWO'), { items: [], more: false })
  assert.deepEqual(store.history('ONE'), before)
  assert.equal(outbound(), 0)
  let limited = false
  for (let i = 0; i < 61 && !limited; i++) limited = (await read()).statusCode === 429
  assert.ok(limited)
})

test('the scoped queue follows the original across triage, busy work, adoption and confirmation', async (t) => {
  const { original, reply, hook, project, rows, read, request, apply, runs } = await setup(t)
  const source = (await original()).json().id
  for (let i = 1; i <= 11; i++) await reply(i)
  const other = { ...issueOpened.issue, number: 29, id: 4333 }
  await hook({ ...issueOpened, issue: other }, 'issues')
  await hook({
    ...commentCreated,
    issue: other,
    comment: {
      ...commentCreated.comment,
      id: 12,
      issue_url: 'https://api.github.com/repos/Org/Repo/issues/29',
    },
  })
  const { id } = apply({ type: 'requirement.create', items: [], value: sampleBrief })
  const scope = '?requirement=' + id
  assert.deepEqual(await rows(scope), { items: [], more: false })
  assert.equal((await read(scope, 'PRODUCT', 'TWO')).statusCode, 404)
  assert.equal((await request('requirements/' + id)).json().replySource, undefined)
  const linked = apply({ type: 'intake.link', id, version: 1, items: [source] })
  assert.equal((await request('requirements/' + id)).json().replySource, true)
  const linkedPage = await rows(scope)
  assert.equal(linkedPage.more, true)
  assert.equal(linkedPage.items.length, 10)
  assert.ok(linkedPage.items.every((r) => r.source === 'org/repo #28' && r.mode === 'noQuestions'))
  assert.equal((await rows(scope + '&offset=10')).items.length, 1)
  const next = apply({
    type: 'requirement.ask',
    id,
    version: linked.version,
    question: 'Which day?',
  })
  const evidence = (await rows(scope)).items[0]!
  assert.deepEqual(evidence.item, {
    id,
    title: sampleBrief.title,
    version: next.version,
    stage: 'definition',
  })
  assert.equal(evidence.mode, 'answer')
  assert.deepEqual(evidence.questions, [{ id: 'Q-1', question: 'Which day?' }])
  assert.equal(runs.claim(project, 'local', ['codex']), null)
  const run = apply({
    type: 'run.queue',
    id,
    version: next.version,
    role: 'analyst',
    engine: 'codex',
  })
  assert.equal((await rows(scope)).items[0]!.mode, 'blocked')
  apply({ type: 'run.cancel', id: run.id })
  const saved = apply({
    type: 'requirement.answer',
    id,
    version: next.version,
    questionId: 'Q-1',
    outcome: 'answered',
    note: 'The day of settlement.',
    reply: { id: evidence.id, version: evidence.version },
  })
  const decision = (await rows(scope + '&status=reviewed')).items[0]!
  assert.equal(decision.decision?.questionId, 'Q-1')
  assert.equal(decision.decision?.note, 'The day of settlement.')
  assert.deepEqual(decision.questions, [])
  assert.equal((await rows(scope)).more, false)
  apply({ type: 'requirement.confirm', id, version: saved.version })
  const upcoming = (await rows(scope)).items[0]!
  assert.equal(upcoming.mode, 'follow')
  assert.equal(upcoming.item?.stage, 'design')
  const detail = await request('requirements/' + id, 'VIEWER')
  assert.equal(detail.json().replySource, undefined)
  assert.equal(detail.statusCode, 200, detail.body)
  assert.doesNotMatch(detail.body, /Private reply|support-person/)
  project.github!.replies = undefined
  assert.equal((await rows(scope)).items[0]?.mode, 'inactive')
  assert.equal((await request('workspace')).json().sourceReplies, 11)
  assert.equal((await rows(scope + '&status=reviewed')).items[0]?.decision?.outcome, 'answered')
})

test('dismissed sources and withdrawn work hold the reply for human review without a path to adoption', async (t) => {
  const { store, original, reply, apply, rows, request, project } = await setup(t)
  const source = (await original()).json().id
  const evidence = (await reply()).json().id
  apply({ type: 'intake.dismiss', items: [source], reason: 'Check the origin' })
  assert.equal((await rows()).items[0]?.mode, 'inactive')
  apply({ type: 'intake.restore', items: [source] })
  const { id } = apply({ type: 'requirement.create', items: [source], value: sampleBrief })
  store.atomic(() =>
    store.save(
      'ONE',
      'requirement',
      Object.assign(store.get('ONE', 'requirement', id), { status: 'withdrawn' }),
    ),
  )
  assert.equal((await rows()).items[0]?.mode, 'withdrawn')
  apply({ type: 'intake.dismissReply', id: evidence, version: 1, reason: 'Outside the scope' })
  project.github!.replies = undefined
  assert.equal((await request('workspace')).json().sourceReplies, 0)
  const reviewed = (await rows('?status=reviewed')).items[0]!
  assert.equal(reviewed.decision?.outcome, 'dismissed')
  assert.equal(reviewed.decision?.note, 'Outside the scope')
  assert.equal(reviewed.decision?.by, 'product')
  assert.equal(reviewed.id, evidence)
})
