import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { planTasks, sampleDesign, scenario, identities } from './fixtures.ts'
import { reviewerOptions } from '../packages/contracts/reviewer-options.ts'
import { page, pageQuery } from '../apps/server/views.ts'
import type { Permission } from '../packages/contracts/model.ts'

const approve = { type: 'review.decide', outcome: 'approve', reason: 'Ready' } as const
const submit = { type: 'review.submit', evidence: 'Merge request' } as const
function reviewFixture(t: TestContext, separateReviews = true) {
  const app = scenario(t, { separateReviews })
  const { project, read, ctx, advance, change } = app
  const roster = (sender?: string) =>
    reviewerOptions(read(), project.members, project.separateReviews, sender)
  const actual = () => {
    const query = pageQuery.parse({ kind: 'requirement', scope: 'reviews' })
    const inQueues = identities.filter((role) => page(ctx(role), query).total > 0)
    const options = roster()!
    assert.deepEqual(options.eligible.map((m) => m.id).sort(), [...inQueues].sort())
    return options
  }
  function design(author: Permission = 'developer') {
    advance('design')
    change({ type: 'design.save', value: sampleDesign }, author)
    change({ type: 'task.import', items: planTasks, owner: 'developer' }, 'developer')
  }
  function finish(first: Permission = 'developer') {
    advance('development')
    change({ type: 'task.move', taskId: 'T-1', status: 'done', evidence: 'Commit A' }, first)
    change({ type: 'task.move', taskId: 'T-2', status: 'done', evidence: 'Commit B' }, 'developer')
  }
  return { ...app, design, finish, roster, actual }
}

test('a different authorized sender only helps the sole signer before a design submission', (t) => {
  const { member, read, design, change, roster, actual, store } = reviewFixture(t)
  member('reviewer').roles = ['viewer']
  design()
  const before = read()
  const events = store.history('ONE')
  const options = roster('admin')!
  assert.equal(options.preview, true)
  assert.equal(options.stage, 'review')
  assert.deepEqual(options.eligible, [])
  assert.deepEqual(options.excluded, [{ id: 'admin', name: 'admin', conflict: 'submitter' }])
  assert.equal(options.alternate?.submitter.id, 'product')
  assert.equal(options.alternate?.signer.id, 'admin')
  assert.deepEqual(roster('product')?.eligible, [{ id: 'admin', name: 'admin' }])
  assert.deepEqual(read(), before)
  assert.deepEqual(store.history('ONE'), events)
  change({ type: 'review.submit' }, 'admin')
  assert.deepEqual(actual().eligible, [])
  assert.equal(actual().alternate, undefined)
  assert.equal(actual().preview, false)
  assert.throws(() => change(approve, 'admin'), /其他成员/)
  change({ type: 'review.decide', outcome: 'return', reason: 'Address feedback' }, 'admin')
  change({ type: 'design.save', value: sampleDesign }, 'developer')
  assert.equal(roster('product')?.eligible[0]?.id, 'admin')
  change({ type: 'review.submit' }, 'product')
  assert.equal(actual().eligible[0]?.id, 'admin')
  change(approve, 'admin')
  assert.equal(read().stage, 'development')
  assert.equal(roster(), undefined)
})

test('the sender cannot regain eligibility by delegation if also the current design author', (t) => {
  const { member, design, roster, actual, change } = reviewFixture(t)
  member('reviewer').roles = ['viewer']
  design('admin')
  assert.equal(roster('admin')?.alternate, undefined)
  assert.equal(roster('product')?.excluded[0]?.conflict, 'author')
  change({ type: 'review.submit' }, 'product')
  assert.equal(actual().eligible.length, 0)
  assert.equal(actual().excluded[0]?.conflict, 'author')
  member('reviewer').roles = ['reviewer']
  assert.equal(actual().eligible[0]?.id, 'reviewer')
  change(approve, 'reviewer')
})

test('finishing a task affects both code review and acceptance even with another submitter', (t) => {
  const { finish, roster, actual, change, member } = reviewFixture(t)
  finish('admin')
  member('reviewer').roles = ['viewer']
  assert.equal(roster('product'), undefined)
  assert.equal(roster('admin')?.alternate, undefined)
  assert.equal(roster('developer')?.excluded[0]?.conflict, 'finisher')
  change(submit, 'developer')
  assert.equal(actual().stage, 'codeReview')
  assert.equal(actual().eligible.length, 0)
  assert.throws(() => change(approve, 'admin'), /其他成员/)
  member('reviewer').roles = ['reviewer']
  assert.equal(actual().eligible[0]?.id, 'reviewer')
  change(approve, 'reviewer')
  assert.equal(actual().stage, 'acceptance')
  assert.equal(actual().excluded[0]?.conflict, 'finisher')
  assert.equal(actual().eligible[0]?.id, 'reviewer')
  const check = {
    type: 'review.check',
    criterion: 0,
    verdict: 'passed',
    evidence: 'Output',
  } as const
  assert.throws(() => change(check, 'admin'), /其他成员/)
  change(check, 'reviewer')
  assert.throws(() => change(approve, 'reviewer'), /逐条验收/)
  change({ ...check, criterion: 1 }, 'reviewer')
  change(approve, 'reviewer')
  assert.equal(roster(), undefined)
})

test('only developers can replace a code submitter, and only active roles are projected', (t) => {
  const { finish, roster, member, project } = reviewFixture(t)
  finish()
  member('reviewer').roles = ['viewer']
  assert.equal(roster('admin')?.alternate?.submitter.id, 'developer')
  member('developer').roles = ['operator']
  assert.equal(roster('admin')?.alternate, undefined)
  for (const id of ['developer', 'viewer', 'operator', 'product', 'foreign'])
    assert.equal(roster(id), undefined)
  project.members = project.members.filter((m) => m.id !== 'admin')
  assert.equal(roster('admin'), undefined)
})

test('standard policy includes contributors and projections stay local to active review stages', (t) => {
  const { design, roster, actual, change, member, read, project } = reviewFixture(t, false)
  assert.equal(roster('developer'), undefined)
  member('admin').name = 'Shared name'
  member('reviewer').name = 'Shared name'
  design('admin')
  assert.equal(roster(), undefined)
  const options = roster('admin')!
  assert.deepEqual(
    options.eligible.map((m) => m.id),
    ['admin', 'reviewer'],
  )
  assert.equal(options.excluded.length, 0)
  assert.ok(!JSON.stringify(options).includes(sampleDesign.solution))
  assert.ok(!JSON.stringify(options).includes('roles'))
  change({ type: 'review.submit' }, 'admin')
  assert.deepEqual(actual().eligible, options.eligible)
  assert.equal(roster('product'), undefined)
  const current = read()
  assert.equal(
    reviewerOptions({ ...current, status: 'withdrawn' }, project.members, false),
    undefined,
  )
  for (const stage of ['release', 'observation', 'done'] as const)
    assert.equal(reviewerOptions({ ...current, stage }, project.members, false), undefined)
  change(approve, 'admin')
})
