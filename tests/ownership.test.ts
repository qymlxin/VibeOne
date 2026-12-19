import test from 'node:test'
import assert from 'node:assert/strict'
import { scenario, sampleBrief } from './fixtures.ts'
import { triage } from '../apps/server/intake.ts'
import { iterationDetails } from '../apps/server/iteration-views.ts'

test('observers cannot be made coordinators and invalid prior assignments require recovery', (t) => {
  const { ctx, id, read, store, member, change } = scenario(t)
  const value = { ...sampleBrief, owner: 'viewer' }
  assert.throws(
    () => store.atomic(() => triage(ctx(), { type: 'requirement.create', value, items: [] })),
    /负责人/,
  )
  assert.throws(() => change({ type: 'requirement.update', value }), /负责人/)
  member('product').roles = ['viewer']
  assert.throws(() => change({ type: 'requirement.confirm' }), /负责人/)
  assert.equal(read().version, 1)
  change({ type: 'requirement.update', value: { ...value, owner: 'operator' } })
  assert.match(store.history('ONE', { requirement: id })[0]!.note, /product → operator/)
  change({ type: 'requirement.confirm' })
  assert.equal(read().stage, 'design')
})

test('iteration risk includes incompatible open task roles but preserves finished work', (t) => {
  const { ctx, id, member, store, advance, read, change } = scenario(t)
  advance('development')
  const plan = store.atomic(() =>
    store.insert('ONE', 'iteration', {
      status: 'open',
      name: 'R',
      goal: 'Export',
      start: '2027-01-01',
      end: '2027-01-10',
      items: [id],
    }),
  )
  const risks = () => iterationDetails(ctx(), plan.id).rows[0]!.risks
  assert.deepEqual(risks(), [])
  member('developer').roles = ['operator']
  assert.deepEqual(risks(), ['owner'])
  change({ type: 'task.move', taskId: read().tasks[0]!.id, status: 'done', evidence: 'Test run' })
  change({ type: 'task.reassign', taskId: read().tasks[1]!.id, owner: 'admin', reason: 'Coverage' })
  assert.deepEqual(risks(), [])
  member('product').roles = ['viewer']
  assert.deepEqual(risks(), ['owner'])
})
