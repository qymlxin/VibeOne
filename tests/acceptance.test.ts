import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scenario, checkpoint } from './fixtures.ts'
import { command } from '../packages/contracts/commands.ts'
import { acceptanceProgress } from '../packages/contracts/model.ts'
import { Runs } from '../apps/server/runs.ts'
import { detail } from '../apps/server/views.ts'

const approve = { type: 'review.decide', outcome: 'approve', reason: '已复核本轮结果' } as const
const check = { type: 'review.check', criterion: 0, verdict: 'passed', evidence: '验证 A' } as const
const reject = {
  type: 'review.decide' as const,
  outcome: 'return' as const,
  reason: '请重做',
  reopened: ['T-1'],
}

test('a submission needs the latest result for each criterion, with preserved attempts', (t) => {
  const { advance, change, read, id, store } = scenario(t)
  for (const invalid of [
    { criterion: -1 },
    { criterion: 30 },
    { criterion: 1.2 },
    { evidence: '  ' },
    { actor: 'reviewer' },
    { verdict: 'ok' },
  ]) {
    assert.equal(command.safeParse({ id, version: 1, ...check, ...invalid }).success, false)
  }
  advance('codeReview')
  assert.throws(() => change(check), /阶段/)
  advance('acceptance')
  const first = read()
  assert.throws(() => change(approve), /逐条验收/)
  assert.throws(() => change({ ...check, criterion: 2 }), /范围/)
  assert.throws(() => change(check, 'product'), /权限/)
  change(check, 'reviewer')
  assert.throws(() => change({ ...check, verdict: 'blocked' }, 'reviewer', first.version), /更新/)
  assert.throws(() => change(approve), /1 \/ 2/)
  change({ ...check, criterion: 1 }, 'admin')
  assert.ok(acceptanceProgress(read()).complete)
  change({ ...check, verdict: 'failed', evidence: '检查新数据时失败' }, 'reviewer')
  assert.throws(() => change(approve), /1 \/ 2/)
  change({ ...check, verdict: 'blocked' })
  assert.throws(() => change(approve), /1 \/ 2/)
  change({ ...check, evidence: '验证已恢复' }, 'reviewer')
  const history = read().checks!
  change(approve)
  assert.equal(read().stage, 'release')
  assert.equal(read().checks, undefined)
  assert.equal(history.length, 5)
  assert.equal(history[1]?.actor.id, 'admin')
  assert.ok(history.every((r) => r.revision === first.submittedRevision && r.at))
  assert.deepEqual(read().decisions.at(-1)?.acceptance, {
    criteria: first.criteria,
    checks: history,
  })
  assert.throws(() => change(check), /阶段/)
  assert.equal(
    store.history('ONE', { requirement: id }).filter((e) => e.type === 'review.check').length,
    5,
  )
})
test('a return reopens the dependency graph and does not carry forward partial results', (t) => {
  const { advance, change, read, project } = scenario(t, { separateReviews: true })
  advance('acceptance')
  project.members.find((m) => m.id === 'developer')!.roles.push('reviewer')
  assert.throws(() => change(check, 'developer'), /其他成员/)
  change(check, 'reviewer')
  const old = read()
  change(reject, 'reviewer')
  assert.equal(read().checks, undefined)
  assert.deepEqual(read().decisions.at(-1)?.acceptance?.checks, old.checks)
  assert.ok(read().tasks.every((t) => t.status === 'todo'))
  advance('acceptance')
  const next = read()
  assert.notEqual(next.submittedRevision, old.submittedRevision)
  assert.equal(acceptanceProgress({ ...next, checks: old.checks }).passed, 0)
  change({ ...check, criterion: 1 }, 'reviewer')
  assert.throws(() => change(approve, 'reviewer'), /1 \/ 2/)
  change(reject, 'reviewer')
  advance('acceptance')
  change(reject, 'reviewer')
  assert.deepEqual(read().decisions.at(-1)?.acceptance?.checks, [])
})
test('only QA advice for this code submission is visible while testing, with no automatic signature', (t) => {
  const { advance, change, read, ctx, project, store, id } = scenario(t)
  const queue = new Runs(store)
  const poll = () => queue.claim(project, 'agent', ['claude'])
  poll()
  const plan = () => detail(ctx(), id).testPlan
  const suggest = (title: string) => {
    store.atomic(() =>
      queue.command(ctx('reviewer'), {
        type: 'run.queue',
        id,
        role: 'qa',
        engine: 'claude',
        version: read().version,
      }),
    )
    const job = poll()!
    assert.throws(() => change(check, 'reviewer'), /AI/)
    const cases = [{ title, criterion: 0, steps: ['查看订单'], expected: '列表加载' }]
    queue.finish(project, {
      id: job.id,
      lease: job.lease,
      steps: [],
      completion: { status: 'succeeded', result: { summary: '待核对', checkpoint, cases } },
    })
    return { run: job.id, cases }
  }
  advance('development')
  suggest('开发自测')
  advance('acceptance')
  assert.equal(plan(), undefined)
  suggest('初次验收')
  const current = suggest('补充验收')
  assert.deepEqual(plan(), current)
  assert.throws(() => change(approve), /逐条验收/)
  change(check)
  assert.deepEqual(plan(), current)
  change(reject)
  assert.equal(plan(), undefined)
  advance('acceptance')
  assert.equal(plan(), undefined)
})
