import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { fixture, sampleBrief } from './fixtures.ts'
import { receive, triage } from '../apps/server/intake.ts'
import { draftList, readDraft, reserveDraft, finishDraft } from '../apps/server/draft-receipts.ts'
import { executeCommand } from '../apps/server/commands.ts'
import { Runs } from '../apps/server/runs.ts'
import { reviewedInput } from '../packages/contracts/intake-drafts.ts'

const target = {
  provider: 'enterprise' as const,
  revision: 'a'.repeat(64),
  origin: 'https://draft.example',
}
const suggestion = {
  draft: {
    title: '草稿标题',
    description: '草稿含敏感背景',
    criteria: ['导出 CSV'],
    questions: ['谁能导出？'],
  },
  references: [[2, 1]],
}
function setup(t: TestContext) {
  let now = Date.now()
  const { project, store, member } = fixture(t, {}, () => new Date(now).toISOString())
  const runs = new Runs(store)
  const ctx = { project, member: member('product'), store }
  const admin = { ...ctx, member: member('admin') },
    viewer = { ...ctx, member: member('viewer') }
  const entries = store.atomic(() =>
    ['收件正文一', '收件正文二'].map((text, i) => {
      const { id } = receive(store, 'ONE', {
        source: 'jira',
        author: '客服',
        origin: 'SHOP-' + i,
        text,
        externalId: 'id-' + i,
      })
      return store.get('ONE', 'intake', id)
    }),
  )
  const items = entries.map((e) => e.id)
  const input = reviewedInput.parse({
    items,
    request: randomUUID(),
    target: target.revision,
    versions: [1, 1],
  })
  const reserve = (row = input, as = ctx) =>
    store.atomic(() =>
      reserveDraft(
        as,
        row,
        target,
        items.map((id) => store.get('ONE', 'intake', id)),
      ),
    )
  const create = { type: 'requirement.create', items, value: sampleBrief, draft: input.request }
  const run = (value: object, as = ctx, key = randomUUID()) => executeCommand(as, runs, key, value)
  const discard = (version: number) =>
    run({ type: 'intake.discardDraft', id: input.request, version })
  return {
    store,
    ctx,
    project,
    admin,
    viewer,
    input,
    items,
    reserve,
    create,
    run,
    discard,
    advance: (ms: number) => {
      now += ms
    },
  }
}

test('reservations are actor and revision bound and recover the original result without another attempt', (t) => {
  const { store, ctx, admin, viewer, input, reserve } = setup(t)
  assert.throws(() => reserve({ ...input, versions: [2, 1] }))
  assert.throws(() => reserve({ ...input, target: 'e'.repeat(64) }))
  assert.throws(() => reserve(input, viewer))
  assert.equal(store.count('ONE', 'intakeDraft'), 0)
  const row = reserve().record!
  assert.throws(() => reserve())
  assert.equal(draftList(ctx, 0).items[0]?.state, 'requested')
  const result = finishDraft(ctx, row, suggestion)
  assert.deepEqual(reserve().existing, result)
  assert.throws(() => reserve(input, admin))
  assert.throws(() => reserve({ ...input, items: input.items.toReversed() }))
  assert.equal(draftList(admin, 0).total, 0)
  assert.throws(() => draftList(viewer, 0))
  assert.throws(() => readDraft(admin, row.id))
  assert.throws(() => readDraft({ ...ctx, project: { ...ctx.project, id: 'ZZ' } }, row.id))
  assert.deepEqual(readDraft(ctx, row.id).draft, result)
  assert.equal(store.count('ONE', 'requirement'), 0)
  assert.equal(store.count('ONE', 'run'), 0)
  assert.equal(store.history('ONE').filter((e) => e.type === 'intake.draftRequested').length, 1)
  assert.doesNotMatch(JSON.stringify(store.history('ONE')), /敏感|收件正文|CSV|草稿标题/)
})

test('only the reviewed actor can adopt the exact sequence, transactionally, without replacing the original suggestions', (t) => {
  const { ctx, store, admin, viewer, reserve, create, run, items, discard } = setup(t)
  const row = reserve().record!
  finishDraft(ctx, row, suggestion)
  assert.throws(() => run(create, admin))
  assert.throws(() => run({ ...create, items: [items[0]] }))
  assert.throws(() => run({ ...create, items: [...items].reverse() }))
  store.onEvent = (e) => {
    if (e.type === 'requirement.create') throw Error('rollback')
  }
  assert.throws(() => run(create), /rollback/)
  store.onEvent = undefined
  assert.equal(draftList(ctx, 0).items[0]?.state, 'ready')
  assert.equal(store.count('ONE', 'intake', 'pending'), 2)
  const key = randomUUID()
  const out = run(create, ctx, key)
  assert.deepEqual(run(create, ctx, key), out)
  assert.equal(draftList(ctx, 0).total, 0)
  assert.equal(store.get('ONE', 'requirement', out.id).title, sampleBrief.title)
  assert.equal(
    store.history('ONE', { requirement: out.id }).filter((e) => e.type === 'intake.draftAdopted')
      .length,
    1,
  )
  const archived = readDraft(viewer, row.id)
  assert.deepEqual(
    archived.entries.map((e) => e.id),
    items,
  )
  assert.equal(archived.draft.title, suggestion.draft.title)
  assert.deepEqual(archived.draft.receipt.references, [[2, 1]])
  assert.throws(() => discard(3))
})
test('a changed and restored selection invalidates review and a discarded draft leaves no suggestions', (t) => {
  const { ctx, store, input, reserve, run, create, discard } = setup(t)
  const row = reserve().record!
  finishDraft(ctx, row, suggestion)
  store.atomic(() => {
    triage(ctx, { type: 'intake.dismiss', items: input.items, reason: '变更' })
    triage(ctx, { type: 'intake.restore', items: input.items })
  })
  assert.equal(draftList(ctx, 0).items[0]?.state, 'outdated')
  assert.throws(() => readDraft(ctx, row.id))
  assert.throws(() => run(create))
  assert.throws(() => discard(1))
  assert.equal(discard(2).version, 3)
  assert.doesNotMatch(JSON.stringify(store.get('ONE', 'intakeDraft', row.id)), /草稿标题|敏感|CSV/)
  assert.equal(store.count('ONE', 'intake', 'pending'), 2)
  assert.equal(draftList(ctx, 0).total, 0)
  assert.throws(() => reserve())
})
test('a pending permission or source change aborts storage and a delayed result cannot overwrite discard', (t) => {
  for (const action of ['disable', 'source', 'stop', 'fail']) {
    const { ctx, store, project, reserve, run, items, discard, advance } = setup(t)
    const first = reserve().record!
    if (action === 'disable')
      project.members = project.members.filter((m) => m.id !== ctx.member.id)
    if (action === 'source') run({ type: 'intake.dismiss', items, reason: '测试' })
    if (action === 'stop') {
      assert.throws(() => discard(1))
      advance(61_000)
      assert.equal(draftList(ctx, 0).items[0]?.state, 'uncertain')
      discard(1)
    }
    if (action === 'fail') assert.equal(finishDraft(ctx, first), undefined)
    else assert.throws(() => finishDraft(ctx, first, suggestion))
    assert.equal(store.get('ONE', 'intakeDraft', first.id).result, undefined)
    assert.throws(() => reserve())
  }
})
test('draft summaries page only the current requester and expose no unreviewed description', (t) => {
  const { ctx, input, reserve, admin } = setup(t)
  for (let i = 0; i < 24; i++) {
    const row = reserve({ ...input, request: randomUUID() }).record!
    finishDraft(ctx, row, suggestion)
  }
  reserve({ ...input, request: randomUUID() }, admin)
  assert.equal(draftList(ctx, 0).total, 24)
  assert.equal(draftList(ctx, 0).items.length, 20)
  assert.equal(draftList(ctx, 20).items.length, 4)
  assert.doesNotMatch(JSON.stringify(draftList(ctx, 0)), /敏感|CSV|收件正文/)
})
