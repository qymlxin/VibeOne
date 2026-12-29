import test from 'node:test'
import assert from 'node:assert/strict'
import {
  compareDesigns,
  compareField,
  revisionChoices,
} from '../apps/web/src/design-differences.ts'
import type { Design, Task, Decision } from '../packages/contracts/model.ts'
import { sampleDesign, sampleScreen } from './fixtures.ts'

const author = { id: 'lead', name: 'Member A' }
const account = { id: 'other', name: 'Member A' }
const at = '2026-12-15T13:00:00.000Z'
const task: Task = {
  id: 'T-1',
  title: '实现',
  status: 'todo',
  role: 'backend',
  owner: 'lead',
  dependencies: ['T-3', 'T-2'],
  criterionIndices: [1, 0],
}
const v1: Design = { ...sampleDesign, revision: 1, at, author, submittedPlan: [task] }
const v2: Design = { ...v1, revision: 2 }
const members = [author, account]

test('text changes use grapheme boundaries and preserve full whitespace and literal markup', () => {
  for (const [a, b, change] of [
    ['前👩🏽‍💻后', '前👩🏿‍💻后', '👩🏿‍💻'],
    ['海边', '海边\n', '\n'],
    ['aab', 'ab', ''],
    ['e\u0301', 'e', 'e'],
    ['abc', 'abc', ''],
    ['', '<>', '<>'],
    ['<i>1</i>', '<i>2</i>', '2'],
  ] as const) {
    const { before, after } = compareField('', a, b)
    assert.equal(before?.join(''), a)
    assert.equal(after?.join(''), b)
    assert.equal(after?.[1], change)
  }
  assert.equal(compareField('', undefined, '').before, undefined)
  assert.deepEqual(compareField('', '', '').after, ['', '', ''])
})
test('the plan comparison excludes task status and proof and normalizes criterion and dependency permutations', () => {
  const after = {
    ...v2,
    submittedPlan: [
      {
        ...task,
        status: 'done' as const,
        dependencies: ['T-2', 'T-3'],
        criterionIndices: [0, 1],
        evidence: 'hidden-proof',
        completionSequence: 12,
        completedBy: account,
      },
    ],
  }
  const result = compareDesigns(v1, after, members)
  assert.ok(result.plan)
  assert.ok(result.rows.every((t) => t.state === 'same'))
  assert.doesNotMatch(JSON.stringify(result), /hidden-proof|completedBy/)
  assert.deepEqual(task.criterionIndices, [1, 0])
  assert.throws(() => compareDesigns(after, v1, members))
})
test('stable task IDs disambiguate duplicate titles, changed owners and roles, added and removed work', () => {
  const a = { ...v1, submittedPlan: [task, { ...task, id: 'T-9' }] }
  const b = {
    ...v2,
    submittedPlan: [
      { ...task, owner: 'other', role: 'qa' as const, criterionIndices: [], dependencies: [] },
      { ...task, id: 'T-10', owner: 'archived' },
    ],
  }
  const result = compareDesigns(a, b, members)
  const tasks = result.rows.filter((row) => row.group === 'plan')
  assert.deepEqual(
    tasks.map((r) => [r.key, r.state]),
    [
      ['task-T-1', 'changed'],
      ['task-T-9', 'removed'],
      ['task-T-10', 'added'],
    ],
  )
  const owner = tasks[0]?.fields.find((f) => f.label === '负责人')
  assert.match(owner?.before?.join('') ?? '', /lead/)
  assert.match(owner?.after?.join('') ?? '', /other/)
  assert.match(JSON.stringify(tasks[2]), /archived/)
  assert.equal(tasks[2]?.fields[0]?.before, undefined)
  assert.equal(tasks[1]?.fields[0]?.after, undefined)
})
test('a missing snapshot never turns a draft into an empty plan', () => {
  for (const [a, b] of [
    [{ ...v1, submittedPlan: undefined }, v2],
    [v1, { ...v2, submittedPlan: undefined }],
  ] as const) {
    const result = compareDesigns(a, b, members)
    assert.equal(result.plan, false)
    assert.deepEqual(
      result.rows.map((x) => x.key),
      ['solution', 'validation', 'risks'],
    )
  }
})
test('page content is ordered, verification is independent and no source text is interpreted', () => {
  const before = { ...v1, screens: [sampleScreen] }
  const after: Design = {
    ...v2,
    risks: '<script>untrusted</script>',
    screens: [
      { ...sampleScreen, error: '失败', fields: [{ label: '华南区', value: '1 笔' }] },
      sampleScreen,
    ],
    verification: {
      actor: account,
      at,
      verdict: 'changes',
      notes: 'wrong',
      report: {
        issues: [{ index: 1, width: 320, mode: 'error' }],
        checked: 3,
        navigated: false,
        retried: true,
      },
    },
  }
  const result = compareDesigns(before, after, members)
  assert.deepEqual(
    result.rows.filter((r) => r.state !== 'same').map((x) => x.key),
    ['risks', 'screen-0', 'screen-1', 'verification'],
  )
  const report = JSON.stringify(result.rows.find((r) => r.key === 'verification'))
  assert.match(report, /320 px/)
  assert.match(report, /第 2 页/)
  assert.equal(result.rows.find((r) => r.key === 'risks')?.fields[0]?.after?.join(''), after.risks)
})
test('only an explicit design return appears on the matching older revision', () => {
  const raised: Decision = {
    stage: 'review',
    actor: author,
    at,
    outcome: 'return',
    reason: 'Address',
    revision: 12,
    designRevision: 1,
  }
  const target = { ...v2, revision: 4 }
  const history = [v2, target, v1, { ...v2, revision: 3, submittedPlan: undefined }]
  const choices = revisionChoices(target, history, [
    raised,
    { ...raised, stage: 'codeReview', reason: 'wrong' },
    { ...raised, designRevision: undefined, reason: 'unknown' },
  ])
  assert.deepEqual(
    choices.earlier.map((r) => r.revision),
    [3, 2, 1],
  )
  assert.equal(choices.earlier.find((r) => r.submitted)?.revision, 2)
  assert.equal(choices.earlier[2]?.returned, 'Address')
  assert.equal(choices.current.returned, undefined)
  assert.equal(revisionChoices(v1, history, [raised]).earlier.length, 0)
})
