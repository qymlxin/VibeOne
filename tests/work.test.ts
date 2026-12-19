import test from 'node:test'
import assert from 'node:assert/strict'
import { scenario, planTasks, sampleDesign } from './fixtures.ts'
import { command, plan } from '../packages/contracts/commands.ts'
import { Problem } from '../apps/server/errors.ts'

test('only reviewed designs and evidenced dependent tasks reach release', (t) => {
  const { read, change, advance, store, id } = scenario(t, { separateReviews: true })
  assert.throws(() => change({ type: 'review.submit' }), Problem)
  assert.throws(() => change({ type: 'requirement.confirm' }, 'viewer'), Problem)
  advance('design')
  assert.throws(() => change({ type: 'review.submit' }), /方案/)
  change({ type: 'design.save', value: sampleDesign })
  assert.throws(() => change({ type: 'review.submit' }), /拆解/)
  change({ type: 'task.import', items: planTasks, owner: 'developer' })
  change({ type: 'review.submit' })
  const reviewed = read()
  assert.throws(
    () => change({ type: 'review.decide', outcome: 'approve', reason: 'I agree' }),
    /其他成员/,
  )
  change({ type: 'review.decide', outcome: 'return', reason: '增加权限失败用例' }, 'reviewer')
  assert.equal(read().stage, 'design')
  assert.throws(() => change({ type: 'review.submit' }), /修订/)
  change(
    { type: 'design.save', value: { ...sampleDesign, validation: '权限失败原型通过' } },
    'developer',
  )
  change({ type: 'review.submit' }, 'developer')
  const version = read().version
  change({ type: 'review.decide', outcome: 'approve', reason: '通过' }, 'reviewer', version)
  assert.throws(
    () =>
      change({ type: 'review.decide', outcome: 'return', reason: '重复提交' }, 'reviewer', version),
    (e) => e instanceof Problem && e.statusCode === 409,
  )
  assert.equal(read().decisions.length, 2)
  assert.deepEqual(read().designs[0], reviewed.designs[0])
  assert.throws(() => change({ type: 'review.submit', evidence: 'PR #1' }), /未完成/)
  assert.throws(() => change({ type: 'task.move', taskId: 'T-2', status: 'doing' }), /前置/)
  assert.throws(() => change({ type: 'task.move', taskId: 'T-1', status: 'done' }), /证据/)
  advance('acceptance')
  assert.throws(() => change({ type: 'review.decide', outcome: 'return', reason: '有误' }), /重开/)
  change(
    { type: 'review.decide', outcome: 'return', reason: '兼容失败', reopened: ['T-1'] },
    'reviewer',
  )
  assert.equal(read().stage, 'development')
  assert.deepEqual(read().decisions.at(-1)?.reopened, ['T-1', 'T-2'])
  assert.equal(read().decisions.at(-1)?.evidence, 'PR #55')
  assert.ok(read().tasks.every((task) => !task.evidence && task.status === 'todo'))
  advance('release')
  assert.equal(read().decisions.length, 6)
  assert.ok(
    store.history('ONE', { requirement: id }).some((entry) => entry.actor.id === 'reviewer'),
  )
})
test('cannot delete, reference foreign tasks or introduce cycles in a draft', (t) => {
  const { change, advance, read } = scenario(t)
  advance('design')
  change({ type: 'task.import', items: planTasks, owner: 'developer' })
  const update = (dependencies: string[]) =>
    change({
      type: 'task.save',
      taskId: 'T-1',
      value: { title: 'first', role: 'backend', owner: 'developer', dependencies },
    })
  assert.throws(() => update(['T-2']), /循环/)
  assert.throws(() => update(['T-3']), /不属于/)
  assert.throws(() => change({ type: 'task.remove', taskId: 'T-1' }), /依赖/)
  change({ type: 'task.remove', taskId: 'T-2' })
  update([])
  assert.equal(read().tasks.length, 1)
  assert.equal(plan.safeParse([{ ...planTasks[0], after: [1] }]).success, false)
  assert.equal(
    command.safeParse({
      type: 'task.move',
      taskId: 'T-1',
      id: 'ONE-1',
      version: 3,
      status: 'done',
      evidence: '   ',
    }).success,
    false,
  )
})
test('frozen scope and review rights are enforced by the service', (t) => {
  const { change, advance } = scenario(t)
  advance('review')
  assert.throws(() => change({ type: 'design.save', value: sampleDesign }), /阶段/)
  assert.throws(
    () => change({ type: 'review.decide', reason: 'OK', outcome: 'approve' }, 'developer'),
    /权限/,
  )
  advance('codeReview')
  change({ type: 'review.decide', outcome: 'return', reopened: ['T-2'], reason: '修订 UI' })
  advance('release')
})
