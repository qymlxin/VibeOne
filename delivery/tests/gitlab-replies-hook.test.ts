import assert from 'node:assert/strict'
import test from 'node:test'
import { gitlab } from '../apps/server/gitlab.ts'
import { gitlabNote } from '../apps/server/gitlab-note.ts'
import { replyTarget } from '../apps/server/reply-thread.ts'
import { receiveVerified } from '../apps/server/return-address.ts'
import { replyPage } from '../packages/contracts/reply-page.ts'
import { fixture } from './fixtures.ts'
import { labEvents, labKey, labLink, signedLab } from './gitlab-replies-fixture.ts'

const token = labKey(labLink.secret)
function issue(data: unknown, event = 'Issue Hook') {
  const { payload, headers } = signedLab(data, event)
  return gitlab(Buffer.from(payload), headers, labLink, token)
}
function candidate(data: unknown, event = 'Note Hook') {
  const { payload, headers } = signedLab(data, event)
  return gitlabNote(Buffer.from(payload), headers, labLink, token)
}

test('only a signed new issue can bind replies, without changing legacy intake or feedback', () => {
  const { original } = labEvents()
  const first = issue(original)!
  assert.deepEqual(first.ticket, { repositoryId: 42, number: '28', objectId: '917' })
  assert.equal(first.externalId, '["https://code.example:8443",42,28]')
  for (const patch of [
    { action: 'reopen' },
    { type: undefined },
    { type: 'Task' },
    { created_at: undefined },
    { created_at: '2000-01-01T00:00:00Z' },
    { id: 2147483648 },
  ]) {
    const row = issue({
      ...original,
      object_attributes: { ...original.object_attributes, ...patch },
    })!
    assert.equal(row.ticket!.repositoryId, undefined)
    assert.equal(row.externalId, first.externalId)
    assert.equal(row.text, first.text)
  }
  assert.equal(issue(original, '')!.ticket!.repositoryId, undefined)
  assert.equal(issue({ ...original, event_type: 'work_item' })!.ticket!.repositoryId, undefined)
  assert.equal(
    issue({ ...original, object_attributes: { ...original.object_attributes, id: undefined } })!
      .ticket,
    undefined,
  )
  const { payload, headers } = signedLab(original, 'Issue Hook')
  const disabled = gitlab(Buffer.from(payload), headers, { ...labLink, replies: undefined }, token)!
  assert.deepEqual(disabled.ticket, { number: '28', objectId: '917' })
})

test('signed GitLab notes use immutable identifiers and preserve only plain text and sender evidence', () => {
  const { note } = labEvents()
  const expected = {
    provider: 'gitlab',
    projectId: 42,
    projectUrl: labLink.projectUrl,
    issueNumber: 28,
    originId: '["https://code.example:8443",42,28]',
    objectId: '917',
    externalId: '813',
    authorId: '71',
    author: 'refund-owner',
    postedAt: note.object_attributes.created_at,
    text: note.object_attributes.note,
  }
  assert.deepEqual(candidate(note), expected)
  for (const path of ['/issues/', '/-/work_items/']) {
    assert.deepEqual(
      candidate({
        ...note,
        object_attributes: {
          ...note.object_attributes,
          url: labLink.projectUrl + path + '28#note_813',
        },
      }),
      expected,
    )
  }
  assert.equal(candidate(note, 'Issue Hook'), null)
  const { payload, headers } = signedLab(note)
  assert.equal(
    gitlabNote(Buffer.from(payload), headers, { ...labLink, replies: undefined }, token),
    null,
  )
  assert.throws(() => gitlabNote(Buffer.from(payload + ' '), headers, labLink, token), /签名/)
  assert.throws(
    () => gitlabNote(Buffer.from(payload), headers, labLink, labKey('LAB_SIGN_OTHER')),
    /签名/,
  )
  for (const patch of [{ id: 43 }, { web_url: 'https://other.example/demo/shop/orders' }]) {
    assert.throws(
      () => candidate({ ...note, project: { ...note.project, ...patch } }),
      /项目未授权/,
    )
  }
})

test('internal, stale, conflicting, unauthorized, edited and unsupported notes cannot start verification', () => {
  const { note } = labEvents()
  const a = note.object_attributes
  const old = '2000-01-01T00:00:00Z'
  for (const patch of [
    { internal: true },
    { internal: null },
    { internal: undefined },
    { system: undefined },
    { system: true },
    { confidential: true },
    { imported: true },
    { author_id: 72 },
    { id: 0 },
    { project_id: 43 },
    { noteable_type: 'MergeRequest' },
    { noteable_type: 'Commit' },
    { noteable_id: 918 },
    { type: 'DiscussionNote' },
    { attachment: 'file' },
    { line_code: 'diff' },
    { commit_id: '123' },
    { action: 'update' },
    { action: 'delete' },
    { updated_by_id: 71 },
    { created_at: old, updated_at: old },
    { updated_at: old },
    { updated_at: undefined },
    { note: '' },
    { note: ' ' },
    { note: '\0' },
    { note: 'a'.repeat(12001) },
    { note: '  【VibeOne · ONE-01】 This is an outbound message.' },
    { url: a.url + '1' },
    { url: a.url.replace('code.example', 'untrusted.example') },
    { url: a.url.replace('28#', '27#') },
    { url: a.url + '?x=1' },
  ])
    assert.equal(candidate({ ...note, object_attributes: { ...a, ...patch } }), null)
  for (const patch of [
    { confidential: true },
    { confidential: undefined },
    { type: 'Task' },
    { id: 918 },
    { project_id: 43 },
    { iid: 0 },
  ])
    assert.equal(candidate({ ...note, issue: { ...note.issue, ...patch } }), null)
  for (const patch of [
    { bot: true },
    { human: false },
    { active: false },
    { username: '' },
    { id: 81 },
    { id: 61 },
    { id: 99 },
  ]) {
    const user = { ...note.user, ...patch }
    assert.equal(
      candidate({ ...note, user, object_attributes: { ...a, author_id: user.id } }),
      null,
    )
  }
  for (const patch of [
    { object_kind: 'issue' },
    { event_type: 'confidential_note' },
    { merge_request: { id: 917 } },
    { snippet: {} },
    { commit: {} },
    { event_type: undefined },
    { project_id: 43 },
    { project: { ...note.project, path_with_namespace: 'org/unrelated' } },
  ])
    assert.equal(candidate({ ...note, ...patch }), null)
})

test('a candidate must match an active local original before any outbound access', (t) => {
  const { store, project } = fixture(t)
  project.gitlab = structuredClone(labLink)
  const { note, original } = labEvents()
  const input = candidate(note)!
  const target = () => replyTarget(store, project, input)
  assert.equal(target(), undefined)
  const row = store.atomic(() => receiveVerified(store, project, issue(original)!))
  assert.equal(target()?.sourceId, row.id)
  assert.equal(target()?.duplicate, false)
  for (const patch of [
    { objectId: '1000' },
    { issueNumber: 29 },
    { projectId: 43 },
    { projectUrl: labLink.projectUrl + '-renamed' },
    { authorId: '61' },
  ]) {
    assert.equal(replyTarget(store, project, { ...input, ...patch }), undefined)
  }
  assert.equal(replyTarget(store, { ...project, id: 'TWO' }, input), undefined)
  project.gitlab.replies!.authors = [72]
  assert.equal(target(), undefined)
  project.gitlab.replies!.authors = [71]
  const stored = store.get(project.id, 'intake', row.id)
  store.atomic(() => store.save(project.id, 'intake', { ...stored, state: 'dismissed' }))
  assert.equal(target(), undefined)
  assert.equal(store.count(project.id, 'sourceReply'), 0)
})

test('no later re-delivery can retroactively grant an old original reply authority', (t) => {
  const { store, project } = fixture(t)
  const { note, original } = labEvents()
  const incoming = issue(original)!
  const row = store.atomic(() => receiveVerified(store, project, incoming))
  project.gitlab = structuredClone(labLink)
  assert.deepEqual(
    store.atomic(() => receiveVerified(store, project, incoming)),
    { id: row.id, duplicate: true },
  )
  assert.equal(replyTarget(store, project, candidate(note)!), undefined)
  assert.equal(store.count(project.id, 'replyThread'), 0)
})

test('review links accept only the corresponding provider and canonical project issue anchor', () => {
  const { note } = labEvents()
  const row = {
    id: 'a'.repeat(64),
    version: 1,
    postedAt: note.object_attributes.created_at,
    source: 'shop',
    original: 'Shop',
    author: 'Chen',
    text: 'Response',
    mode: 'unlinked',
    questions: [],
  }
  const valid = (url: string, provider = 'gitlab') =>
    replyPage.safeParse({ items: [{ ...row, url, provider }], more: false }).success
  const url = note.object_attributes.url
  assert.ok(valid(url))
  for (const variant of [
    url.replace('https:', 'http:'),
    url.replace('code.example', 'user@code.example'),
    url.replace('#note_', '#issuecomment-'),
    url.replace('/-/issues/', '?/-/issues/'),
    url.replace('/-/issues/', '#/-/issues/'),
    url + '?x=1',
    url + '/../',
    url.replace('shop', '../shop'),
    'javascript:alert(1)',
  ])
    assert.equal(valid(variant), false)
  assert.equal(valid(url, 'github'), false)
  assert.equal(valid(url, 'feishu'), false)
})
