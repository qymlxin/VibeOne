import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { loadConfig } from '../apps/server/config.ts'
import { executeCommand } from '../apps/server/commands.ts'
import { Runs } from '../apps/server/runs.ts'
import { createServer } from '../apps/server/server.ts'
import { pluginGroups } from '../packages/contracts/catalog.ts'
import { replyPage } from '../packages/contracts/reply-page.ts'
import { fixture, settings, sampleBrief, testKey } from './fixtures.ts'
import { labEvents, labKey, labLink, labProof, signedLab } from './gitlab-replies-fixture.ts'

async function setup(t: TestContext) {
  const { users, projects } = settings()
  const { store } = fixture(t)
  const base = projects[0]!
  const config = loadConfig(
    {
      users,
      projects: [
        {
          ...base,
          gitlab: labLink,
          subscriptions: [
            {
              id: 'all',
              name: 'All',
              url: 'https://hooks.invalid/events',
              events: pluginGroups,
              signingKey: 'EVENT_SIGN',
            },
          ],
        },
        {
          id: 'TWO',
          name: 'Second',
          members: base.members,
          gitlab: {
            ...labLink,
            secret: 'LAB_SIGN_TWO',
            feedback: { token: 'LAB_POST_TWO' },
            replies: { ...labLink.replies, token: 'LAB_VERIFY_TWO' },
          },
        },
      ],
    },
    labKey,
  )
  const [project] = config.projects
  const runs = new Runs(store)
  const { note, original } = labEvents()
  let outbound = 0
  const deny = async () => {
    outbound++
    throw Error('Unexpected outbound call')
  }
  const reads: string[] = []
  const proof = labProof(note)
  const upstream: { read: (id: string) => Promise<Response> } = {
    read: async (id) =>
      Response.json({
        data: { ...proof, note: { ...proof.note, id } },
      }),
  }
  const app = await createServer({
    origin: 'https://work.example',
    config,
    store,
    feedbackHttp: deny,
    draftHttp: deny,
    mergeHttp: deny,
    gitlabReadHttp: async (url, init) => {
      assert.equal(url, 'https://code.example:8443/api/graphql')
      const body = JSON.parse(String(init?.body))
      const id = body.variables.note
      reads.push(id)
      return upstream.read(id)
    },
  })
  t.after(() => app.close())
  function post(
    body: unknown,
    event = 'Note Hook',
    scope = 'ONE',
    key = scope === 'ONE' ? 'LAB_SIGN' : 'LAB_SIGN_TWO',
  ) {
    const { headers, payload } = signedLab(body, event, labKey(key))
    return app.inject({
      method: 'POST',
      url: '/api/hooks/' + scope + '/gitlab',
      payload,
      headers: { ...headers, host: 'work.example', 'content-type': 'application/json' },
    })
  }
  const start = (scope = 'ONE') => post(original, 'Issue Hook', scope)
  const comment = (id = 813, text = note.object_attributes.note, scope = 'ONE') =>
    post(
      {
        ...note,
        object_attributes: {
          ...note.object_attributes,
          id,
          note: text,
          url: labLink.projectUrl + '/-/issues/28#note_' + id,
        },
      },
      'Note Hook',
      scope,
    )
  const read = (query = '', role = 'PRODUCT', scope = 'ONE') =>
    app.inject({
      method: 'GET',
      url: '/api/projects/' + scope + '/source-replies' + query,
      headers: { host: 'work.example', authorization: 'Bearer ' + testKey('USER_' + role) },
    })
  const rows = async (query = '') => {
    const response = await read(query)
    assert.equal(response.statusCode, 200, response.body)
    return replyPage.parse(response.json()).items
  }
  const ctx = {
    store,
    project: project!,
    member: project!.members.find((m) => m.id === 'product')!,
  }
  const apply = (action: unknown) => executeCommand(ctx, runs, randomUUID(), action)
  return {
    post,
    start,
    comment,
    apply,
    read,
    rows,
    store,
    project: project!,
    note,
    original,
    proof,
    upstream,
    reads,
    outbound: () => outbound,
  }
}

test('reject before network when the project, grant, freshness, parent or signed visibility is unproven', async (t) => {
  const { post, start, comment, note, reads, store, project } = await setup(t)
  assert.deepEqual((await comment()).json(), { ignored: true })
  await start()
  assert.equal((await post(note, 'Note Hook', 'ONE', 'LAB_SIGN_TWO')).statusCode, 401)
  assert.equal((await post(note, 'Note Hook', 'TWO', 'LAB_SIGN')).statusCode, 401)
  assert.equal((await post({ ...note, project: { ...note.project, id: 77 } })).statusCode, 403)
  for (const body of [
    { ...note, event_type: 'confidential_note' },
    { ...note, issue: { ...note.issue, confidential: true } },
    { ...note, issue: { ...note.issue, confidential: undefined } },
    {
      ...note,
      issue: { ...note.issue, id: 918 },
      object_attributes: { ...note.object_attributes, noteable_id: 918 },
    },
    { ...note, object_attributes: { ...note.object_attributes, internal: true } },
    { ...note, object_attributes: { ...note.object_attributes, internal: undefined } },
    { ...note, object_attributes: { ...note.object_attributes, system: true } },
    { ...note, object_attributes: { ...note.object_attributes, action: 'update' } },
    labEvents(Date.now() - 600_000).note,
  ])
    assert.deepEqual((await post(body)).json(), { ignored: true })
  assert.deepEqual((await post(note, 'Issue Hook')).json(), { ignored: true })
  assert.deepEqual((await comment(813, '【VibeOne · ONE-1】Receipt')).json(), { ignored: true })
  assert.deepEqual((await comment(813, 'Different project', 'TWO')).json(), { ignored: true })
  project.gitlab!.replies = undefined
  assert.deepEqual((await comment()).json(), { ignored: true })
  assert.equal(reads.length, 0)
  assert.equal(store.count('ONE', 'sourceReply'), 0)
})

test('a verified receipt is immutable, project scoped and limited to product review', async (t) => {
  const { start, comment, post, read, rows, store, reads, outbound, note, original } =
    await setup(t)
  const source = (await start()).json()
  const before = store.count('ONE', 'delivery')
  const first = (await comment()).json()
  assert.equal(first.duplicate, false)
  assert.deepEqual((await comment(813, 'Replacement text')).json(), {
    id: first.id,
    duplicate: true,
  })
  assert.equal(reads.length, 1)
  assert.equal(store.get('ONE', 'sourceReply', first.id).resource, source.id)
  assert.equal(store.count('ONE', 'delivery'), before)
  assert.equal(store.count('ONE', 'intake'), 1)
  assert.equal(store.history('ONE')[0]!.type, 'reply.received')
  assert.equal(store.history('ONE')[0]!.requirement, undefined)
  assert.equal((await read('', 'VIEWER')).statusCode, 403)
  assert.deepEqual((await read('', 'PRODUCT', 'TWO')).json().items, [])
  const [row] = await rows()
  assert.equal(row?.mode, 'unlinked')
  assert.equal(row?.provider, 'gitlab')
  assert.equal(row?.source, 'orders #28')
  assert.equal(row?.url, note.object_attributes.url)
  assert.equal(row?.author, note.user.username)
  assert.equal(row?.text, note.object_attributes.note)
  assert.doesNotMatch(
    JSON.stringify(row),
    /redacted@|rendered content|Replacement text|LAB_|authority|authorId|externalId|resource/,
  )
  await start('TWO')
  const second = (await comment(813, 'Second project', 'TWO')).json()
  assert.notEqual(second.id, first.id)
  assert.equal(store.find('TWO', 'sourceReply', first.id), undefined)
  const other = { ...original.object_attributes, id: 918, iid: 29 }
  await post({ ...original, object_attributes: other }, 'Issue Hook')
  const collision = await post({
    ...note,
    issue: other,
    object_attributes: {
      ...note.object_attributes,
      noteable_id: other.id,
      url: labLink.projectUrl + '/-/issues/29#note_813',
    },
  })
  assert.equal(collision.statusCode, 409)
  assert.equal(reads.length, 2)
  assert.equal(outbound(), 0)
})

test('denied or unavailable current evidence leaves no body, event or public provider details', async (t) => {
  const { start, comment, store, proof, upstream, note } = await setup(t)
  await start()
  const before = store.history('ONE')
  for (const data of [
    { ...proof, note: null },
    { ...proof, issue: { ...proof.issue, confidential: true } },
    { ...proof, note: { ...proof.note, internal: true } },
    { ...proof, note: { ...proof.note, imported: true } },
    { ...proof, note: { ...proof.note, lastEditedBy: { id: proof.note.author.id } } },
    { ...proof, note: { ...proof.note, author: { ...proof.note.author, bot: true } } },
  ]) {
    upstream.read = async () => Response.json({ data })
    assert.deepEqual((await comment()).json(), { ignored: true })
  }
  const marker =
    'sensitive-header ' + labKey(labLink.replies.token) + ' ' + note.object_attributes.note
  upstream.read = async () => Response.json({ data: proof, errors: [{ message: marker }] })
  const unavailable = await comment()
  assert.equal(unavailable.statusCode, 503)
  assert.equal(unavailable.json().code, 'gitlab_unavailable')
  assert.doesNotMatch(unavailable.body, /sensitive-header|test-only|refund/)
  assert.deepEqual(store.history('ONE'), before)
  assert.equal(
    store.db.prepare("SELECT count(*) AS n FROM records WHERE body LIKE '%refund%'").get()?.n,
    0,
  )
  upstream.read = async () => Response.json({ data: proof })
  assert.equal((await comment()).json().duplicate, false)
})

test('only a versioned human decision uses the evidence and receipt never runs or posts', async (t) => {
  const { start, comment, project, store, read, rows, apply, note, outbound } = await setup(t)
  const source = (await start()).json()
  const item = apply({
    type: 'requirement.create',
    value: sampleBrief,
    items: [source.id],
    questions: ['Which month?'],
  })
  const current = () => store.get('ONE', 'requirement', item.id)
  const before = current()
  const fresh = (await comment()).json()
  assert.deepEqual(current(), before)
  const scope = '?requirement=' + item.id
  const [pending] = await rows(scope)
  assert.equal(pending?.mode, 'answer')
  const action = {
    type: 'requirement.answer',
    id: item.id,
    version: before.version,
    questionId: 'Q-1',
    outcome: 'answered',
    note: 'Use the settlement date.',
    reply: { id: fresh.id, version: 1 },
  }
  project.gitlab!.replies!.authors = [72]
  assert.throws(() => apply(action), { statusCode: 409 })
  const [inactive] = await rows(scope)
  assert.equal(inactive?.mode, 'inactive')
  assert.equal(inactive?.url, undefined)
  project.gitlab!.replies!.authors = [71]
  assert.throws(() => apply({ ...action, reply: { id: fresh.id, version: 2 } }), {
    statusCode: 409,
  })
  apply(action)
  assert.equal(current().clarifications?.[0]?.decisions[0]?.reply?.id, fresh.id)
  assert.equal((await rows(scope + '&status=reviewed'))[0]?.decision?.note, action.note)
  for (const value of [current(), store.history('ONE'), store.list('ONE', 'delivery')])
    assert.ok(!JSON.stringify(value).includes(note.object_attributes.note))
  assert.equal((await read(scope, 'DEVELOPER')).statusCode, 403)
  const state = current()
  store.atomic(() =>
    store.save('ONE', 'requirement', Object.assign(state, { status: 'withdrawn' })),
  )
  const frozen = current()
  const history = store.history('ONE', { requirement: item.id })
  await comment(815)
  assert.equal((await rows(scope))[0]?.mode, 'withdrawn')
  assert.deepEqual(current(), frozen)
  assert.deepEqual(store.history('ONE', { requirement: item.id }), history)
  assert.equal(store.count('ONE', 'run'), 0)
  assert.equal(outbound(), 0)
})
