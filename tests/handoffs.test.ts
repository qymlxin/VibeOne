import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { Runs } from '../apps/server/runs.ts'
import { command } from '../packages/contracts/commands.ts'
import type { Track, Permission, Result, WorkOrder } from '../packages/contracts/model.ts'
import { checkpoint, scenario, sampleDesign, sampleScreen, planTasks } from './fixtures.ts'

function group(t: TestContext) {
  const fixture = scenario(t)
  const { project, store, ctx, read, id } = fixture
  const queue = new Runs(store)
  const poll = () => queue.claim(project, 'active', ['codex', 'claude'])
  poll()
  const send = (track: Track, taskId?: string, member: Permission = 'developer') =>
    store.atomic(() =>
      queue.command(ctx(member), {
        type: 'run.sequence',
        track,
        engine: 'codex',
        id,
        version: read().version,
        taskId,
        instruction: '内部标准',
      }),
    )
  const finish = (job: WorkOrder, result: Result) =>
    queue.finish(project, {
      id: job.id,
      lease: job.lease,
      steps: [],
      completion: { status: 'succeeded', result: { checkpoint, ...result } },
    })
  const run = (job: WorkOrder) => store.get('ONE', 'run', job.id)
  return { ...fixture, queue, poll, send, finish, run }
}
test('proposal steps carry structured evidence under the same engine and frozen revision', (t) => {
  const { poll, send, finish, run, advance, read, store } = group(t)
  assert.throws(() => send('proposal'), /设计/)
  advance('design')
  const original = read()
  assert.throws(() => send('proposal', undefined, 'reviewer'), /权限/)
  assert.throws(() => send('proposal', 'T-1'), /指定/)
  send('proposal', undefined, 'product')
  const first = poll()!
  assert.equal(first.role, 'designer')
  assert.equal(
    command.safeParse({
      type: 'run.sequence',
      track: 'proposal',
      role: 'developer',
      engine: 'codex',
      id: original.id,
      version: 1,
    }).success,
    false,
  )
  finish(first, {
    summary: '交互摘要',
    design: { ...sampleDesign, solution: '窄屏结构', screens: [sampleScreen] },
    diff: 'not-for-handoff',
  })
  const second = poll()!
  assert.equal(second.role, 'architect')
  assert.match(first.prompt, /design.screens/)
  assert.match(second.prompt, /窄屏结构/)
  assert.match(second.prompt, /选择导出内容/)
  assert.doesNotMatch(second.prompt, /not-for-handoff/)
  finish(second, { summary: '技术摘要', design: sampleDesign })
  const third = poll()!
  assert.equal(third.role, 'planner')
  assert.match(third.prompt, /交互摘要/)
  assert.match(third.prompt, /技术摘要/)
  assert.equal(third.engine, 'codex')
  assert.deepEqual(run(third).sequence?.previous, [first.id, second.id])
  assert.equal(run(first).sequence?.id, run(third).sequence?.id)
  finish(third, { summary: '建议', plan: planTasks })
  assert.equal(poll(), null)
  assert.equal(store.count('ONE', 'run', 'succeeded'), 3)
  assert.deepEqual(read(), original)
})
test('one coding role, read-only handoff and cancellation cannot auto-complete a task', (t) => {
  const { queue, ctx, poll, send, finish, run, advance, read, store } = group(t)
  advance('development')
  assert.throws(() => send('implementation', 'T-2'), /前置/)
  assert.throws(() => send('implementation', 'T-1', 'product'), /权限/)
  send('implementation', 'T-1')
  const job = poll()!
  assert.equal(job.role, 'backend')
  finish(job, { summary: '变更要点' })
  const reviewer = poll()!
  assert.equal(reviewer.role, 'reviewer')
  assert.match(reviewer.prompt, /变更要点/)
  store.atomic(() => queue.command(ctx('developer'), { type: 'run.cancel', id: reviewer.id }))
  finish(reviewer, { summary: '迟到的评审' })
  assert.equal(run(reviewer).status, 'cancelled')
  assert.equal(poll(), null)
  assert.equal(read().tasks[0]?.status, 'todo')
})
test('a failed review, updated content, and revoked permissions all stop advancement', (t) => {
  const { project, poll, send, finish, run, advance, read, queue, store } = group(t)
  advance('review')
  send('inspection', undefined, 'reviewer')
  const job = poll()!
  queue.finish(project, {
    id: job.id,
    lease: job.lease,
    steps: [],
    completion: { status: 'failed', error: 'sdk_error' },
  })
  assert.equal(poll(), null)
  send('inspection')
  const step = poll()!
  store.atomic(() => store.save('ONE', 'requirement', { ...read(), description: '新信息' }))
  finish(step, { summary: '旧版审查记录' })
  assert.match(run(step).sequence!.stopped!, /更新/)
  assert.equal(run(step).result?.summary, '旧版审查记录')
  assert.equal(poll(), null)
  const last = send('inspection')
  project.members.find((x) => x.id === 'developer')!.roles = ['viewer']
  assert.equal(poll(), null)
  assert.equal(store.get('ONE', 'run', last.id).error, 'assignment_changed')
  assert.equal(store.count('ONE', 'run', 'queued'), 0)
})
test('inspection transfers concerns to QA without casting a human vote', (t) => {
  const { poll, send, finish, advance, read } = group(t)
  advance('acceptance')
  const original = read()
  send('inspection', undefined, 'reviewer')
  const job = poll()!
  assert.equal(job.role, 'reviewer')
  finish(job, { summary: '边界场景未测' })
  const qa = poll()!
  assert.equal(qa.role, 'qa')
  assert.match(qa.prompt, /边界场景未测/)
  assert.match(qa.prompt, /criterion/)
  finish(qa, {
    summary: '补充空文件覆盖',
    cases: [{ criterion: 0, title: '空文件', steps: ['无数据时导出'], expected: '仅表头' }],
  })
  assert.deepEqual(read(), original)
})

test('QA cannot reference a criterion outside the submission or leave a blocked lease', (t) => {
  const { poll, send, finish, advance, run, read } = group(t)
  advance('acceptance')
  const revision = read()
  send('inspection')
  finish(poll()!, { summary: '请核对' })
  const qa = poll()!
  assert.equal(
    finish(qa, {
      summary: '越界',
      cases: [
        { criterion: revision.criteria.length, title: '未知标准', steps: ['试验'], expected: '无' },
      ],
    }).status,
    'failed',
  )
  assert.equal(run(qa).error, 'invalid_output')
  assert.equal(run(qa).result, undefined)
  assert.deepEqual(read(), revision)
  send('inspection')
  assert.equal(poll()?.role, 'reviewer')
})

test('accept a proposal atomically only at its original requirement revision', (t) => {
  const { poll, advance, send, finish, change, read, store } = group(t)
  advance('design')
  const original = read()
  send('proposal')
  const designer = poll()!
  finish(designer, { summary: '交互', design: { ...sampleDesign, screens: [] } })
  finish(poll()!, { summary: '架构', design: sampleDesign })
  const planner = poll()!
  finish(planner, { summary: '任务', plan: planTasks })
  const adopt = {
    type: 'proposal.adopt' as const,
    owner: 'developer',
    run: planner.id,
    value: { ...sampleDesign, validation: '实际测试了 390 和 1280 屏幕' },
  }
  assert.throws(() => change({ ...adopt, owner: 'external' }), /成员/)
  assert.throws(() => change({ ...adopt, run: designer.id }), /当前需求版本/)
  assert.throws(() => change(adopt, 'reviewer'), /权限/)
  assert.deepEqual(read(), original)
  assert.throws(() => change({ ...adopt, owner: undefined, owners: ['developer'] }), /每项任务/)
  assert.throws(
    () => change({ ...adopt, owner: undefined, owners: ['developer', 'viewer'] }),
    /有权执行/,
  )
  assert.deepEqual(read(), original)
  change({ ...adopt, owner: undefined, owners: ['developer', 'admin'] }, 'product')
  assert.deepEqual(
    read().tasks.map((t) => t.owner),
    ['developer', 'admin'],
  )
  const item = read()
  assert.equal(item.stage, 'design')
  assert.equal(item.designs[0]?.sourceRun, planner.id)
  assert.equal(item.designs[0]?.validation, adopt.value.validation)
  assert.deepEqual(item.tasks[1]?.dependencies, ['T-1'])
  assert.equal(item.tasks[0]?.owner, 'developer')
  assert.equal(
    store.history('ONE', { requirement: item.id }).filter((e) => e.type === 'task.import').length,
    1,
  )
  assert.throws(() => change(adopt), /当前需求版本/)
  assert.deepEqual(read(), item)
})

test('multi-role handoffs stop when a reviewed checkout changed', (t) => {
  const { poll, send, finish, advance, run, read } = group(t)
  advance('development')
  send('implementation', 'T-1')
  const job = poll()!
  assert.equal(job.expected, undefined)
  const edited = { ...checkpoint, files: 1 }
  finish(job, { summary: '已实现', checkpoint: edited, changes: ['src/orders.ts'] })
  const next = poll()!
  assert.deepEqual(next.expected, edited)
  finish(next, { summary: '不一致的版本', checkpoint: { ...edited, tree: 'f'.repeat(40) } })
  assert.equal(run(next).error, 'checkout_changed')
  assert.equal(run(next).status, 'failed')
  assert.equal(run(next).result, undefined)
  assert.equal(poll(), null)
  assert.equal(read().tasks[0]?.status, 'todo')
})
