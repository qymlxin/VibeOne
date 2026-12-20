import test from 'node:test'
import assert from 'node:assert/strict'
import { command, plan } from '../packages/contracts/commands.ts'
import { criteriaMap, lostLinks } from '../packages/contracts/criteria-map.ts'
import { executeCommand } from '../apps/server/commands.ts'
import { Plugins } from '../apps/server/plugins.ts'
import { Runs } from '../apps/server/runs.ts'
import { Problem } from '../apps/server/errors.ts'
import { planTasks, sampleBrief, sampleDesign, scenario } from './fixtures.ts'

const save = (indices?: number[], taskId?: string, title = '订单导出') => ({
  type: 'task.save' as const,
  taskId,
  value: {
    title,
    owner: 'developer',
    role: 'backend' as const,
    dependencies: [] as string[],
    ...(indices !== undefined && { criterionIndices: indices }),
  },
})

test('criterion indices are distinct bounded numbers in the frozen requirement only', (t) => {
  const { advance, read, change, id, store } = scenario(t)
  const create = save([0])
  assert.throws(() => change(create, 'product'), /阶段/)
  advance('design')
  const before = read()
  for (const indices of [
    [-1],
    [0.1],
    [0, 0],
    [30],
    ['0'],
    [null],
    ['T-1'],
    [{}],
    Array.from({ length: 31 }, (_, i) => i),
  ]) {
    assert.equal(
      command.safeParse({
        ...create,
        id,
        version: before.version,
        value: { ...create.value, criterionIndices: indices },
      }).success,
      false,
    )
  }
  const initialEvents = store.history('ONE')
  for (const values of [[0, 0], [1, 2], [-1], [1.5]]) {
    assert.throws(() => change(save(values), 'developer'), /验收标准/)
  }
  for (const role of ['viewer', 'reviewer', 'operator'] as const) {
    assert.throws(() => change(create, role), /权限/)
  }
  assert.throws(() => change(save([1], 'T-404'), 'developer'), /不属于/)
  assert.deepEqual(read(), before)
  assert.deepEqual(store.history('ONE'), initialEvents)
  change(save([1, 0]), 'product')
  assert.deepEqual(read().tasks[0]?.criterionIndices, [0, 1])
  assert.match(store.history('ONE')[0]!.note, /T-1 · 关联标准 无 → 1、2/)
  assert.throws(
    () => change(save([], 'T-1'), 'developer', before.version),
    (e) => e instanceof Problem && e.statusCode === 409,
  )
  change(save(undefined, 'T-1', '旧版调用保留关联'), 'developer')
  assert.deepEqual(read().tasks[0]?.criterionIndices, [0, 1])
  change(save([], 'T-1'), 'product')
  assert.equal(Object.hasOwn(read().tasks[0]!, 'criterionIndices'), false)
  assert.match(store.history('ONE')[0]!.note, /关联标准 1、2 → 无/)
})

test('one row per criterion survives identical titles and multiple assignments without inferring from dependencies', (t) => {
  const { change, advance, read } = scenario(t)
  const criteria = ['重复标准', '重复标准', '核对权限', '订单导出']
  change({ type: 'requirement.update', value: { ...sampleBrief, criteria } }, 'product')
  advance('design')
  change(save([2, 0]))
  const second = save([0])
  second.value.dependencies = ['T-1']
  change(second)
  change(save())
  const rows = criteriaMap(criteria, read().tasks)
  assert.deepEqual(
    rows.map((row) => row.tasks.map((task) => task.id)),
    [['T-1', 'T-2'], [], ['T-1'], []],
  )
  assert.equal(rows[0]?.tasks[1]?.status, 'waiting')
  assert.equal(rows[2]?.tasks[0]?.status, 'todo')
  assert.deepEqual(lostLinks(rows, 'T-1', []), [2])
  assert.deepEqual(lostLinks(rows, 'T-1', [2]), [])
  assert.deepEqual(lostLinks(rows, 'T-2', []), [])
  assert.throws(() => change({ type: 'task.remove', taskId: 'T-1' }), /解除/)
  const archived = criteriaMap(criteria, read().tasks, [
    { id: 'T-2', owner: 'admin', status: 'done' },
  ])
  assert.deepEqual(
    archived.map((row) => row.tasks.length),
    [1, 0, 0, 0],
  )
  assert.equal(archived[0]?.tasks[0]?.status, 'done')
  assert.equal(archived[0]?.tasks[0]?.owner, 'admin')
})

test('a returned design keeps its mapping when a task is changed, removed, or replaced in the new plan', (t) => {
  const { advance, change, read, store } = scenario(t, { separateReviews: true })
  advance('design')
  change({ type: 'design.save', value: sampleDesign }, 'developer')
  change(save([0]), 'developer')
  change(save([1]), 'developer')
  change({ type: 'review.submit' }, 'developer')
  const first = read().designs[0]!
  assert.deepEqual(
    first.submittedPlan?.map((t) => t.criterionIndices),
    [[0], [1]],
  )
  assert.throws(() => change(save([], 'T-1')), /阶段/)
  assert.throws(() => change({ type: 'task.remove', taskId: 'T-2' }), /阶段/)
  change({ type: 'review.decide', outcome: 'return', reason: '重核关联' }, 'reviewer')
  change(save([1], 'T-1', '仅负责第二条'), 'product')
  change({ type: 'task.remove', taskId: 'T-2' }, 'developer')
  assert.match(store.history('ONE')[0]!.note, /T-2 · 移除关联标准 2/)
  change(save(), 'product')
  assert.deepEqual(
    read().tasks.map((t) => t.id),
    ['T-1', 'T-3'],
  )
  assert.deepEqual(read().designs[0], first)
  change({ type: 'design.save', value: { ...sampleDesign, validation: '回归通过' } }, 'developer')
  change({ type: 'review.submit' }, 'product')
  assert.deepEqual(
    read().designs[1]?.submittedPlan?.map((t) => t.criterionIndices),
    [[1], undefined],
  )
  advance('development')
  assert.throws(() => change(save([0], 'T-3')), /阶段/)
  change({ type: 'task.reassign', taskId: 'T-1', owner: 'admin', reason: '交接' }, 'product')
  assert.deepEqual(read().tasks[0]?.criterionIndices, [1])
  assert.equal(read().designs[1]?.submittedPlan?.[0]?.owner, 'developer')
  advance('acceptance')
  assert.throws(
    () => change({ type: 'review.decide', outcome: 'approve', reason: '完成' }, 'reviewer'),
    /逐条验收/,
  )
  advance('release')
  assert.deepEqual(read().designs[0], first)
})

test('old task imports and adopted SDK plans do not create links even when names exactly match', (t) => {
  const { advance, ctx, store, read, id, change } = scenario(t)
  advance('design')
  const proposal = planTasks.map((task, i) => ({ ...task, title: sampleBrief.criteria[i]! }))
  assert.equal(plan.safeParse([{ ...proposal[0], criterionIndices: [0] }]).success, false)
  change({ type: 'task.import', items: proposal, owner: 'developer' }, 'product')
  const run = store.atomic(() =>
    store.insert('ONE', 'run', {
      requirement: id,
      revision: read().version,
      engine: 'codex',
      role: 'planner',
      status: 'succeeded',
      requester: ctx().member,
      steps: [],
      instruction: 'Plan',
      sequence: {
        id: 'sequence',
        track: 'proposal',
        roles: ['designer', 'architect', 'planner'],
        previous: ['design', 'architecture'],
      },
      result: { summary: 'Plan', plan: proposal },
    }),
  )
  change(
    { type: 'proposal.adopt', owner: 'developer', run: run.id, value: sampleDesign },
    'product',
  )
  assert.equal(read().tasks.length, 4)
  assert.ok(read().tasks.every((t) => !Object.hasOwn(t, 'criterionIndices')))
  change({ type: 'review.submit' }, 'developer')
  advance('release')
  assert.ok(
    read().decisions.every((d) => !d.acceptance || !Object.hasOwn(d.acceptance, 'linkedTasks')),
  )
})

test('idempotent task saves keep criteria private from plugin envelopes and SDK input', (t) => {
  const { advance, ctx, store, project, config, read, id, change } = scenario(t, {
    subscriptions: [
      {
        id: 'test',
        name: 'Review',
        url: 'https://example.org/receiver',
        events: ['task'],
        signingKey: 'KEY',
      },
    ],
  })
  new Plugins(config, store)
  advance('design')
  const runs = new Runs(store)
  const payload = { ...save([0, 1]), id, version: read().version }
  const execute = (request: object) =>
    executeCommand(ctx('product'), runs, 'criterion-link', request)
  const result = execute(payload)
  assert.deepEqual(execute(payload), result)
  assert.equal(read().tasks.length, 1)
  assert.throws(() => execute({ ...payload, value: save([]).value }), /请求编号/)
  const queued = store.list('ONE', 'delivery')
  assert.equal(queued.length, 1)
  assert.equal(queued[0]?.event.type, 'task.save')
  assert.doesNotMatch(JSON.stringify(queued), /criterionIndices|关联标准|文件可用|订单导出/)
  change({ type: 'design.save', value: sampleDesign }, 'developer')
  change({ type: 'review.submit' }, 'developer')
  advance('development')
  runs.claim(project, 'isolated', ['claude'])
  store.atomic(() =>
    runs.command(ctx('developer'), {
      id,
      version: read().version,
      type: 'run.queue',
      engine: 'claude',
      taskId: 'T-1',
      role: 'backend',
    }),
  )
  const job = runs.claim(project, 'isolated', ['claude'])!
  assert.ok(job.prompt.includes(sampleBrief.criteria[0]!))
  assert.doesNotMatch(job.prompt, /criterionIndices|linkedTasks|关联标准/)
})
