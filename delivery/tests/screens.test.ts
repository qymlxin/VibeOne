import test from 'node:test'
import assert from 'node:assert/strict'
import { scenario, planTasks, sampleDesign } from './fixtures.ts'
import { design, command } from '../packages/contracts/commands.ts'
import type { ScreenSpec, LayoutReport } from '../packages/contracts/screens.ts'
import { workspace } from '../apps/server/views.ts'
import { Runs } from '../apps/server/runs.ts'
import { ChatConnections } from '../apps/server/chat.ts'

const screen: ScreenSpec = {
  title: '导出',
  caption: '核对',
  kind: 'summary',
  fields: [{ label: '文件', value: 'CSV' }],
  action: '生成',
  empty: '无',
  error: '错误',
}
const value = { ...sampleDesign, screens: [screen, { ...screen, title: '详情' }] }
const report: LayoutReport = { checked: 16, navigated: true, retried: true, issues: [] }
const signed = {
  type: 'design.verify',
  designRevision: 1,
  verdict: 'pass',
  report,
  notes: 'Verified desktop, mobile and error handling.',
} as const
test('only bounded data is accepted for a prototype, never a verdict in a draft', () => {
  assert.deepEqual(design.parse(value), value)
  for (const bad of [
    { script: 'execute()' },
    { action: '\n' },
    { caption: 'a'.repeat(161) },
    { kind: 'html' },
    { fields: [] },
    { fields: Array(9).fill(screen.fields[0]) },
    { fields: [{ label: 'x', value: 'x', link: 'example.com' }] },
  ])
    assert.equal(design.safeParse({ ...value, screens: [{ ...screen, ...bad }] }).success, false)
  assert.equal(design.safeParse({ ...value, screens: Array(7).fill(screen) }).success, false)
  assert.equal(design.safeParse({ ...value, verification: { verdict: 'pass' } }).success, false)
  const ref = { id: 'SHOP-1', version: 1 }
  assert.ok(command.safeParse({ ...ref, ...signed }).success)
  assert.ok(
    !command.safeParse({
      ...ref,
      ...signed,
      report: { ...report, issues: [{ width: 400, index: 0, mode: 'ready' }] },
    }).success,
  )
})
test('a saved prototype requires current, complete and immutable human evidence', (t) => {
  const { ctx, store, read, change, advance } = scenario(t, { requirePrototype: true })
  assert.equal(workspace(ctx(), new Runs(store), new ChatConnections()).requirePrototype, true)
  advance('design')
  change({ type: 'design.save', value: sampleDesign })
  change({ type: 'task.import', items: planTasks, owner: 'developer' })
  assert.throws(() => change({ type: 'review.submit' }), /页面原型/)
  assert.throws(() => change(signed), /没有/)
  change({ type: 'design.save', value })
  assert.throws(() => change(signed), /最新/)
  const sign = { ...signed, designRevision: 2 }
  assert.throws(() => change(sign, 'operator'), /权限/)
  assert.throws(() => change(sign, 'viewer'), /权限/)
  const previous = read()
  const issue = { width: 320 as const, index: 1, mode: 'empty' as const }
  for (const invalid of [
    { checked: 8 },
    { navigated: false },
    { retried: false },
    { issues: [issue] },
    { issues: [{ ...issue, index: 2 }] },
    { issues: [issue, issue] },
  ]) {
    assert.throws(() => change({ ...sign, report: { ...report, ...invalid } }), /布局/)
  }
  assert.deepEqual(read(), previous)
  change(
    {
      ...sign,
      verdict: 'changes',
      report: { ...report, issues: [issue] },
      notes: 'Wrap the error text.',
    },
    'reviewer',
  )
  assert.throws(() => change(sign), /已有/)
  assert.throws(() => change({ type: 'review.submit' }), /原型验证/)
  change({ type: 'design.save', value })
  assert.equal(read().designs.at(-1)?.verification, undefined)
  assert.throws(
    () => change({ ...signed, designRevision: 3 }, 'developer', previous.version),
    /更新/,
  )
  change({ ...signed, designRevision: 3 }, 'developer')
  const evidence = read().designs.at(-1)?.verification!
  assert.equal(evidence.actor.id, 'developer')
  assert.equal(evidence.notes, signed.notes)
  assert.equal(evidence.report.checked, 16)
  change({ type: 'review.submit' })
  assert.throws(() => change({ ...signed, designRevision: 3 }), /阶段/)
  change({ type: 'review.decide', outcome: 'return', reason: 'revise' })
  change({ type: 'design.save', value })
  assert.throws(() => change({ type: 'review.submit' }), /原型验证/)
  assert.deepEqual(read().designs[2]?.verification, evidence)
  assert.equal(read().designs[1]?.verification?.verdict, 'changes')
  assert.equal(store.history('ONE', {}).filter((e) => e.type === 'design.verify').length, 2)
})
test('even projects without a mandatory prototype check any attached screens', (t) => {
  const { advance, change } = scenario(t)
  advance('design')
  change({ type: 'design.save', value })
  change({ type: 'task.import', items: planTasks, owner: 'developer' })
  assert.throws(() => change({ type: 'review.submit' }), /原型验证/)
  change(signed)
  change({ type: 'review.submit' })
})
