import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { executeCommand } from '../apps/server/commands.ts'
import { Runs } from '../apps/server/runs.ts'
import { command } from '../packages/contracts/commands.ts'
import { openQuestions } from '../packages/contracts/clarifications.ts'
import { expectedOutput, outputSchema } from '../packages/contracts/runner.ts'
import { checkpoint, sampleBrief, scenario } from './fixtures.ts'

const confirm = { type: 'requirement.confirm' } as const
const ask = { type: 'requirement.ask', question: '退款如何统计？' } as const
const answer = {
  type: 'requirement.answer',
  questionId: 'Q-1',
  outcome: 'answered',
  note: '只统计未退款的订单',
} as const
test('intake questions are admitted by a human in the atomic create command, with safe replay', (t) => {
  const { ctx, store } = scenario(t)
  const runs = new Runs(store)
  const command = (c: unknown, key = randomUUID()) => executeCommand(ctx('product'), runs, key, c)
  const intake = command({ type: 'intake.add', text: '希望提供业务报表' })
  const draft = {
    type: 'requirement.create',
    items: [intake.id],
    value: sampleBrief,
    questions: ['单价含税吗？'],
  }
  const key = randomUUID()
  assert.throws(() => command({ ...draft, questions: [' VAT ', 'ＶＡＴ'] }, key), /已存在/)
  assert.equal(store.get('ONE', 'intake', intake.id).state, 'pending')
  const created = command(draft, key)
  assert.deepEqual(command(draft, key), created)
  const read = () => store.get('ONE', 'requirement', created.id)
  assert.equal(read().clarifications?.length, 1)
  assert.equal(read().clarifications?.[0]?.actor.id, 'product')
  assert.equal(read().clarifications?.[0]?.revision, 1)
  const edit = {
    type: 'requirement.update',
    id: created.id,
    version: read().version,
    value: sampleBrief,
  }
  command({ ...edit, questions: [ask.question] })
  assert.throws(() => command(edit), /已更新/)
  command({ ...edit, version: read().version, questions: [] })
  assert.deepEqual(
    read().clarifications?.map((q) => q.id),
    ['Q-1', 'Q-2'],
  )
  assert.equal(openQuestions(read().clarifications).length, 2)
  assert.throws(
    () =>
      executeCommand({ ...ctx(), project: { ...ctx().project, id: 'TWO' } }, runs, randomUUID(), {
        ...answer,
        id: created.id,
        version: read().version,
      }),
    /未找到/,
  )
})
test('unanswered questions block confirmation, preserve the decision trail and lock on confirmation', (t) => {
  const { change, read } = scenario(t)
  assert.throws(() => change(ask, 'viewer'), /权限/)
  change(ask, 'operator')
  assert.throws(() => change(ask, 'product'), /已存在/)
  assert.throws(() => change(answer, 'reviewer'), /权限/)
  assert.throws(() => change({ ...answer, questionId: 'Q-2' }), /此需求/)
  assert.throws(() => change({ ...answer, outcome: 'reopened' }), /状态/)
  assert.throws(() => change(confirm), /待确认/)
  change(answer, 'product')
  assert.throws(() => change(answer), /状态/)
  change({ ...answer, outcome: 'reopened', note: '补充部分退款规则' })
  assert.throws(() => change(confirm), /待确认/)
  change({ ...answer, outcome: 'excluded', note: '部分退款另开工单' }, 'product')
  assert.equal(openQuestions(read().clarifications).length, 0)
  change(confirm, 'product')
  const q = read().clarifications![0]!
  assert.deepEqual(
    q.decisions.map((d) => d.outcome),
    ['answered', 'reopened', 'excluded'],
  )
  assert.deepEqual(
    q.decisions.map((d) => d.revision),
    [3, 4, 5],
  )
  assert.equal(q.decisions[0]?.note, answer.note)
  assert.equal(q.actor.id, 'operator')
  assert.throws(() => change({ ...answer, outcome: 'reopened' }), /阶段/)
  assert.throws(() => change({ ...ask, question: 'late' }), /阶段/)
})
test('retained and suggested questions share bounds and actor restrictions', (t) => {
  const { change } = scenario(t)
  const ref = { id: 'ONE-1', version: 2 }
  for (const text of ['  ', 'a\nb', 'x'.repeat(481)])
    assert.equal(command.safeParse({ ...ref, ...ask, question: text }).success, false)
  for (const text of ['  ', 'x'.repeat(1201)])
    assert.equal(command.safeParse({ ...ref, ...answer, note: text }).success, false)
  const draft = {
    summary: '先核对业务规则',
    brief: {
      title: sampleBrief.title,
      description: sampleBrief.description,
      criteria: sampleBrief.criteria,
      questions: [ask.question],
    },
  }
  assert.ok(expectedOutput('analyst').safeParse(draft).success)
  assert.ok(!expectedOutput('reviewer').safeParse(draft).success)
  assert.match(JSON.stringify(outputSchema('analyst')), /questions/)
  change({
    type: 'requirement.update',
    value: sampleBrief,
    questions: Array.from({ length: 15 }, (_, i) => 'Question ' + i),
  })
  assert.throws(() => change(ask), /15/)
})
test('only current clarification facts reach a new SDK role after a decision reopens', (t) => {
  const { project, store, id, ctx, read, change } = scenario(t)
  const runs = new Runs(store)
  const poll = () => runs.claim(project, 'pilot', ['codex'])
  poll()
  const queue = () => {
    store.atomic(() =>
      runs.command(ctx('product'), {
        type: 'run.queue',
        engine: 'codex',
        role: 'analyst',
        id,
        version: read().version,
      }),
    )
    return poll()!
  }
  change(ask)
  change(answer)
  const first = queue()
  assert.ok(first.prompt.includes(answer.note))
  const reopen = { ...answer, outcome: 'reopened', note: '待财务确认' } as const
  assert.throws(() => change(reopen), /执行/)
  const brief = {
    title: sampleBrief.title,
    description: sampleBrief.description,
    criteria: sampleBrief.criteria,
    questions: ['额外建议'],
  }
  runs.finish(project, {
    id: first.id,
    lease: first.lease,
    steps: [],
    completion: {
      status: 'succeeded',
      result: { checkpoint, brief, summary: '先前判断 ' + answer.note },
    },
  })
  assert.equal(read().clarifications?.length, 1)
  change(reopen)
  const second = queue()
  assert.ok(!second.prompt.includes(answer.note))
  assert.ok(!second.prompt.includes(reopen.note))
  assert.deepEqual(JSON.parse(second.prompt.split('\n').at(-1)!).clarifications, [
    { question: ask.question, status: 'open' },
  ])
})
