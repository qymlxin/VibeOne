import test from 'node:test'
import assert from 'node:assert/strict'
import { planTasks, sampleScreen, sampleDesign, scenario } from './fixtures.ts'
import { command } from '../packages/contracts/commands.ts'
import { executeCommand } from '../apps/server/commands.ts'
import { Runs } from '../apps/server/runs.ts'
import {
  reviewTargets,
  pendingFindings,
  findingHistoryLimit,
  findingLimit,
} from '../packages/contracts/review-threads.ts'

const open = { type: 'review.open', anchor: 'solution', note: '超时是否生成重复文件？' } as const
const resolve = {
  type: 'review.respond',
  finding: 'R-1',
  action: 'resolve',
  note: '验证导出任务的幂等记录',
} as const
const reply = { ...resolve, action: 'reply', note: '改为复用未完成记录' } as const
const reopen = { ...resolve, action: 'reopen', note: '断网时还需复查' } as const
const approve = { type: 'review.decide', outcome: 'approve', reason: '已复核' } as const
const rework = { ...approve, outcome: 'return', reason: '修订后重新送审' } as const

test('only submitted locations and bounded messages can create a finding', (t) => {
  const { read, advance, change, id } = scenario(t)
  for (const patch of [
    { note: '' },
    { note: ' ' },
    { note: 'A'.repeat(601) },
    { note: 'a\0b' },
    { anchor: 'build:mine' },
    { anchor: 'task:../..' },
    { anchor: 'criterion:00' },
    { label: 'forged' },
    { actor: { id: 'reviewer' } },
  ])
    assert.equal(command.safeParse({ ...open, id, version: 1, ...patch }).success, false)
  for (const patch of [
    { action: 'drop' },
    { note: '\t' },
    { finding: '' },
    { submittedRevision: 4 },
  ])
    assert.equal(command.safeParse({ ...resolve, id, version: 1, ...patch }).success, false)
  assert.throws(() => change(open), /评审期间/)
  advance('review')
  for (const anchor of ['change', 'build', 'criterion:2', 'screen:0', 'task:T-55'])
    assert.throws(() => change({ ...open, anchor }), /问题位置/)
  assert.deepEqual(
    reviewTargets(read()).map((t) => t.value),
    ['solution', 'validation', 'risks', 'task:T-1', 'task:T-2', 'criterion:0', 'criterion:1'],
  )
  change({ ...open, anchor: 'task:T-2' }, 'reviewer')
  assert.equal(read().findings![0]!.label, '任务 T-2 · 下载')
  assert.throws(() => change({ ...open, anchor: 'task:T-2' }), /已在跟进/)
  assert.throws(() => change({ ...reply, finding: 'R-9' }), /不属于/)
})

test('the original page and submission stay fixed across return, revision and re-review', (t) => {
  const { advance, read, change } = scenario(t, { separateReviews: true })
  advance('design')
  change({ type: 'design.save', value: { ...sampleDesign, screens: [sampleScreen] } }, 'developer')
  change(
    {
      type: 'design.verify',
      designRevision: 1,
      verdict: 'pass',
      notes: '两种宽度和错误重试通过',
      report: { checked: 8, navigated: true, retried: true, issues: [] },
    },
    'product',
  )
  change({ type: 'task.import', items: planTasks, owner: 'developer' }, 'developer')
  change({ type: 'review.submit' }, 'developer')
  const original = read()
  change({ ...open, anchor: 'screen:0' }, 'reviewer')
  change(reply, 'developer')
  assert.throws(() => change(approve, 'reviewer'), /待核对/)
  assert.throws(() => change(reopen, 'reviewer'), /当前状态/)
  change(rework, 'reviewer')
  assert.throws(() => change(resolve, 'reviewer'), /评审期间/)
  change({ type: 'design.save', value: sampleDesign }, 'developer')
  change({ type: 'review.submit' }, 'developer')
  assert.throws(() => change(approve, 'reviewer'), /待核对/)
  const current = read()
  assert.notEqual(current.submittedRevision, original.submittedRevision)
  assert.equal(pendingFindings(current)[0]?.label, '页面 1 · 选择导出内容')
  change(resolve, 'reviewer')
  assert.throws(() => change(reply, 'product'), /当前状态/)
  assert.throws(() => change(resolve, 'reviewer'), /当前状态/)
  assert.equal(read().stage, 'review')
  change(reopen, 'reviewer')
  assert.throws(() => change(approve, 'reviewer'), /待核对/)
  change(resolve, 'reviewer')
  change(approve, 'reviewer')
  const saved = read()
  assert.deepEqual(saved.designs[0], original.designs[0])
  const finding = saved.findings![0]!
  assert.equal(finding.submittedRevision, original.submittedRevision)
  assert.deepEqual(
    finding.events.map((e) => e.action),
    ['reply', 'resolve', 'reopen', 'resolve'],
  )
  assert.equal(finding.events.at(-1)?.submittedRevision, current.submittedRevision)
  assert.equal(finding.events.at(-1)?.actor.id, 'reviewer')
  assert.equal(saved.decisions.at(-1)?.revision, current.submittedRevision)
  assert.equal(saved.stage, 'development')
  assert.throws(() => change(reopen), /评审期间/)
})

test('a code review after rework keeps blockers while previous design findings remain closed', (t) => {
  const { advance, read, change } = scenario(t, { separateReviews: true })
  advance('review')
  change(open, 'reviewer')
  change(resolve, 'reviewer')
  advance('codeReview')
  assert.throws(() => change(reopen, 'reviewer'), /不属于/)
  assert.throws(() => change(open, 'reviewer'), /问题位置/)
  change({ ...open, anchor: 'change' }, 'reviewer')
  assert.throws(() => change(approve, 'reviewer'), /待核对/)
  assert.throws(() => change(rework, 'reviewer'), /重开/)
  change({ ...rework, reopened: ['T-1'] }, 'reviewer')
  const last = read().decisions.at(-1)!
  assert.equal(last.evidence, 'PR #55')
  advance('codeReview')
  assert.equal(pendingFindings(read())[0]?.id, 'R-2')
  assert.throws(() => change(approve, 'reviewer'), /待核对/)
  change({ ...resolve, finding: 'R-2' }, 'reviewer')
  change(approve, 'reviewer')
  assert.equal(read().stage, 'acceptance')
  assert.throws(() => change({ ...reopen, finding: 'R-2' }), /评审期间/)
})

test('independent review also binds administrators, keeps replies open and enforces version and lease', (t) => {
  const { advance, read, change, ctx, store, member, project, id } = scenario(t, {
    separateReviews: true,
  })
  advance('review')
  member('developer').roles.push('admin')
  assert.throws(() => change(open, 'developer'), /独立评审人/)
  assert.throws(() => change(open, 'operator'), /权限/)
  change(open, 'reviewer')
  const version = read().version
  assert.throws(() => change(reply, 'viewer'), /权限/)
  assert.throws(() => change(resolve, 'developer'), /独立评审人/)
  change(reply, 'developer')
  assert.throws(() => change(resolve, 'reviewer', version), /更新/)
  const queue = new Runs(store)
  queue.claim(project, 'agent', ['codex'])
  store.atomic(() =>
    queue.command(ctx('reviewer'), {
      type: 'run.queue',
      id,
      version: read().version,
      role: 'reviewer',
      engine: 'codex',
    }),
  )
  assert.throws(() => change(reply, 'developer'), /AI/)
  const job = queue.claim(project, 'agent', ['codex'])!
  assert.ok(job)
  assert.ok(!JSON.stringify(job).includes(open.note))
  assert.ok(!JSON.stringify(job).includes(reply.note))
  assert.throws(() => change(resolve, 'reviewer'), /AI/)
})

test('retries are atomic, never log finding bodies and reserve the last resolution slot', (t) => {
  const { advance, read, change, id, store, ctx } = scenario(t)
  advance('review')
  const runs = new Runs(store)
  const send = (data: unknown) => executeCommand(ctx('reviewer'), runs, 'review-request-1', data)
  const body = { id, version: read().version, ...open }
  const saved = send(body)
  assert.deepEqual(send(body), saved)
  assert.throws(() => send({ ...body, note: 'different' }))
  for (let i = 0; i < findingHistoryLimit - 1; i++) change(reply, 'operator')
  assert.throws(() => change(reply), /上限/)
  change(resolve)
  assert.throws(() => change(reopen), /上限/)
  for (let i = 1; i < findingLimit; i++) change({ ...open, note: '确认第 ' + i + ' 项' })
  assert.throws(() => change(open), /上限/)
  for (let i = 2; i <= findingLimit; i++) change({ ...resolve, finding: 'R-' + i })
  change(approve)
  const log = JSON.stringify(store.history('ONE', {}))
  for (const c of [open, reply, resolve]) assert.ok(!log.includes(c.note))
  assert.equal(read().findings?.length, findingLimit)
  assert.equal(read().stage, 'development')
})
