import test from 'node:test'
import assert from 'node:assert/strict'
import { executeCommand } from '../apps/server/commands.ts'
import { digest } from '../apps/server/config.ts'
import { Problem } from '../apps/server/errors.ts'
import { Plugins } from '../apps/server/plugins.ts'
import { Runs } from '../apps/server/runs.ts'
import { affectedTaskIds, currentReturn, openStandards } from '../packages/contracts/rework.ts'
import { scenario, sampleDesign } from './fixtures.ts'

const revise = (reopened: string[]) =>
  ({ type: 'review.decide', outcome: 'return', reason: '复核门店权限', reopened }) as const
const reset = { type: 'task.move', taskId: 'T-1', status: 'todo' } as const
const finish = (taskId: string, evidence = 'PR #55') =>
  ({ type: 'task.move', taskId, status: 'done', evidence }) as const

test('preview and mutations use direct-first breadth-first order with a single entry for each join', (t) => {
  const { change, read, advance, store, id } = scenario(t, { separateReviews: true })
  advance('design')
  change({ type: 'design.save', value: sampleDesign }, 'developer')
  const after = [[], [0], [0], [1, 2], [], [3]]
  change(
    {
      type: 'task.import',
      owner: 'developer',
      items: after.map((after, i) => ({ title: 'Check ' + i, role: 'backend', after })),
    },
    'developer',
  )
  change({ type: 'review.submit' }, 'developer')
  advance('codeReview')
  const first = read()
  assert.deepEqual(affectedTaskIds(first.tasks, []), [])
  assert.deepEqual(affectedTaskIds(first.tasks, ['T-2']), ['T-2', 'T-4', 'T-6'])
  assert.deepEqual(affectedTaskIds(first.tasks, ['T-1']), ['T-1', 'T-2', 'T-3', 'T-4', 'T-6'])
  const direct = ['T-3', 'T-1']
  const ids = ['T-3', 'T-1', 'T-4', 'T-2', 'T-6']
  assert.deepEqual(affectedTaskIds(first.tasks, direct), ids)
  assert.throws(() => change(revise(['T-1', 'T-1']), 'reviewer'), /重复/)
  assert.throws(() => change(revise(['T-1', 'T-7']), 'reviewer'), /不属于/)
  assert.throws(() => change(revise(direct), 'developer'), /权限/)
  assert.deepEqual(read(), first)
  change(revise(direct), 'reviewer')
  const updated = read(),
    decision = currentReturn(updated)!
  assert.equal(decision.stage, 'codeReview')
  assert.deepEqual(decision.reopened, ids)
  assert.equal(decision.rework?.revision, updated.version)
  assert.deepEqual(decision.rework?.selected, direct)
  assert.deepEqual(
    decision.rework?.prior,
    ids.map((id) => ({
      id,
      owner: 'developer',
      status: 'done',
      completedBy: 'developer',
      evidenceSha256: digest('PR #55'),
      sequence: first.tasks.find((t) => t.id === id)?.completionSequence,
    })),
  )
  for (const task of updated.tasks) {
    const prior = first.tasks.find((t) => t.id === task.id)!
    if (!ids.includes(task.id)) assert.deepEqual(task, prior)
    else {
      assert.equal(task.status, 'todo')
      assert.equal(task.evidence, undefined)
      assert.equal(task.completedBy, undefined)
      assert.equal(task.completionSequence, undefined)
      assert.deepEqual(task.dependencies, prior.dependencies)
      assert.equal(task.owner, prior.owner)
    }
  }
  const event = store.history('ONE', { requirement: id })[0]!
  assert.match(event.note, /直接选择 T-3、T-1/)
  assert.ok(event.note.includes('T-3 #' + first.tasks[2]!.completionSequence))
  assert.doesNotMatch(event.note, /PR #55|Check [0-9]/)
  assert.equal(currentReturn({ ...updated, status: 'withdrawn' }), undefined)
  assert.equal(currentReturn({ ...updated, submittedRevision: updated.version }), undefined)
  advance('codeReview')
  assert.equal(currentReturn(read()), undefined)
  change(revise(['T-1']), 'reviewer')
  const second = currentReturn(read())!
  assert.deepEqual(second.rework?.selected, ['T-1'])
  assert.equal(second.reopened?.length, ids.length)
  assert.deepEqual(read().decisions.at(-2), decision)
  assert.notEqual(second.rework?.prior[0]?.sequence, first.tasks[0]?.completionSequence)
})

test('acceptance return guidance uses the latest check in that submission and leaves current checks empty', (t) => {
  const { change, read, advance } = scenario(t)
  advance('acceptance')
  const check = (criterion: number, verdict: 'passed' | 'failed' | 'blocked') =>
    change(
      { type: 'review.check', criterion, verdict, evidence: 'private test detail' },
      'reviewer',
    )
  check(0, 'failed')
  check(0, 'passed')
  check(1, 'blocked')
  change(revise(['T-2']), 'reviewer')
  const item = read(),
    decision = currentReturn(item)!
  assert.equal(decision.revision, item.submittedRevision)
  assert.equal(decision.acceptance!.checks.length, 3)
  assert.equal(item.checks, undefined)
  assert.equal(item.tasks[0]?.status, 'done')
  assert.equal(item.tasks[1]?.status, 'todo')
  assert.equal(item.evidence, undefined)
  const { checks, criteria } = decision.acceptance!
  const previous = { ...checks[1]!, criterion: 1, revision: decision.revision - 1 }
  const open = openStandards([...criteria, 'untested'], [...checks, previous], decision.revision)
  assert.deepEqual(open, [
    { index: 1, title: criteria[1], verdict: 'blocked' },
    { index: 2, title: 'untested', verdict: undefined },
  ])
  assert.doesNotMatch(
    JSON.stringify({ open, rework: decision.rework }),
    /private test detail|PR #55/,
  )
  advance('acceptance')
  assert.equal(currentReturn(read()), undefined)
  assert.equal(read().checks, undefined)
  assert.throws(
    () => change({ type: 'review.decide', outcome: 'approve', reason: 'OK' }, 'reviewer'),
    /逐条验收/,
  )
  advance('release')
  assert.equal(currentReturn(read()), undefined)
})

test('manual reopening distinguishes completed, in-progress and pending tasks and preserves previous actions in audit', (t) => {
  const { change, read, advance, store, id } = scenario(t)
  advance('development')
  change(finish('T-1', 'restricted details'), 'developer')
  const sequence = read().tasks[0]?.completionSequence
  assert.ok(sequence)
  assert.equal(sequence, store.history('ONE', { requirement: id })[0]?.seq)
  const old = read()
  change({ type: 'task.move', taskId: 'T-2', status: 'doing' }, 'developer')
  assert.throws(
    () => change(reset, 'developer', old.version),
    (e) => e instanceof Problem && e.statusCode === 409,
  )
  assert.throws(() => change(reset, 'viewer'), /权限/)
  assert.throws(() => change(reset, 'operator'), /权限/)
  change(reset, 'developer')
  const item = read(),
    manual = item.lastManualRework!
  assert.equal(manual.actor.id, 'developer')
  assert.equal(manual.rework.revision, item.version)
  assert.deepEqual(manual.rework.selected, ['T-1'])
  assert.deepEqual(
    manual.rework.prior.map((t) => t.status),
    ['done', 'doing'],
  )
  assert.equal(manual.rework.prior[0]?.sequence, sequence)
  assert.equal(manual.rework.prior[1]?.sequence, undefined)
  assert.equal(manual.rework.prior[1]?.evidenceSha256, undefined)
  assert.doesNotMatch(JSON.stringify(item), /restricted details/)
  assert.equal(currentReturn(item), undefined)
  assert.throws(() => change(finish('T-2'), 'developer'), /前置/)
  assert.throws(() => change({ type: 'review.submit', evidence: 'PR #3' }, 'developer'), /未完成/)
  change(finish('T-1'), 'developer')
  change(reset, 'developer')
  assert.deepEqual(
    read().lastManualRework?.rework.prior.map((t) => t.status),
    ['done', 'todo'],
  )
  advance('codeReview')
  assert.equal(read().lastManualRework, undefined)
  const traces = store.history('ONE', { requirement: id }).filter((e) => e.note.startsWith('重开 '))
  assert.equal(traces.length, 2)
  assert.ok(traces[1]?.note.includes('原完成审计 T-1 #' + sequence))
  assert.doesNotMatch(JSON.stringify(traces), /restricted details/)
  change(revise(['T-1']), 'reviewer')
  change(finish('T-1'), 'developer')
  change(reset, 'developer')
  assert.ok(read().lastManualRework)
  assert.equal(currentReturn(read())?.stage, 'codeReview')
})

test('an audit write cannot outlive a failed completion, and retries apply each action once', (t) => {
  const { advance, ctx, store, id, read } = scenario(t)
  advance('development')
  const runs = new Runs(store)
  const execute = (key: string, change: object) =>
    executeCommand(ctx('developer'), runs, key, change)
  const before = read()
  const command = { ...finish('T-1'), id, version: before.version }
  const events = () => store.history('ONE', { requirement: id })
  const initial = events()
  store.db.exec(
    "CREATE TEMP TRIGGER reject_task BEFORE UPDATE OF body ON records WHEN NEW.kind='requirement' BEGIN SELECT RAISE(ABORT,'blocked'); END",
  )
  assert.throws(() => execute('finish-1', command), /blocked/)
  assert.deepEqual(read(), before)
  assert.deepEqual(events(), initial)
  store.db.exec('DROP TRIGGER reject_task')
  const result = execute('finish-1', command)
  assert.deepEqual(execute('finish-1', command), result)
  assert.equal(events().length, initial.length + 1)
  assert.equal(read().tasks[0]?.completionSequence, events()[0]?.seq)
  const again = { ...reset, id, version: result.version }
  const reopened = execute('reopen-1', again)
  assert.deepEqual(execute('reopen-1', again), reopened)
  assert.equal(events().length, initial.length + 2)
  assert.throws(() => execute('reopen-1', { ...again, taskId: 'T-2' }), /请求编号/)
})

test('old completions retain a digest without guessing a sequence from identical audit text', (t) => {
  const { advance, read, change, store } = scenario(t)
  advance('codeReview')
  const old = read()
  delete old.tasks[0]!.completionSequence
  store.atomic(() => store.save('ONE', 'requirement', old))
  change(revise(['T-1']), 'reviewer')
  const first = currentReturn(read())!
  assert.equal(first.rework?.prior[0]?.sequence, undefined)
  assert.equal(first.rework?.prior[0]?.evidenceSha256, digest('PR #55'))
  const restored = read()
  delete restored.decisions.at(-1)!.rework
  store.atomic(() => store.save('ONE', 'requirement', restored))
  assert.equal(currentReturn(read())?.rework, undefined)
  assert.deepEqual(currentReturn(read())?.reopened, ['T-1', 'T-2'])
  advance('release')
  assert.ok(read().decisions.some((d) => d.reopened && !d.rework))
})

test('completion references and private evidence stay out of notifications, plugin envelopes and queued SDK instructions', (t) => {
  const { store, project, id, read, change, advance, ctx, config } = scenario(t, {
    subscriptions: [
      {
        id: 'test',
        name: 'review',
        events: ['task', 'review'],
        url: 'https://example.org/receiver',
        signingKey: 'SIGN',
      },
    ],
  })
  new Plugins(config, store)
  store.db.prepare("INSERT INTO favorites VALUES('ONE','viewer',?)").run(id)
  advance('development')
  change(finish('T-1', 'PRIVATE_TASK_BODY'), 'developer')
  advance('acceptance')
  change(
    { type: 'review.check', criterion: 0, verdict: 'failed', evidence: 'PRIVATE_CHECK_BODY' },
    'reviewer',
  )
  change(revise(['T-1']), 'reviewer')
  const topics = store.db
    .prepare("SELECT source FROM notification_topics WHERE project='ONE'")
    .all()
  const pending = store.list('ONE', 'delivery')
  assert.ok(topics.length)
  assert.ok(pending.some((d) => d.event.type === 'review.decide'))
  const runs = new Runs(store)
  runs.claim(project, 'local', ['codex'])
  store.atomic(() =>
    runs.command(ctx('developer'), {
      id,
      version: read().version,
      type: 'run.queue',
      engine: 'codex',
      role: 'backend',
      taskId: 'T-1',
    }),
  )
  const job = runs.claim(project, 'local', ['codex'])!
  assert.ok(job.prompt.includes('复核门店权限'))
  assert.doesNotMatch(
    JSON.stringify([topics, pending, job.prompt]),
    /PRIVATE_|evidenceSha256|completionSequence|原完成审计|rework|直接选择/,
  )
  assert.throws(() => change(finish('T-1'), 'developer'), /执行/)
})
