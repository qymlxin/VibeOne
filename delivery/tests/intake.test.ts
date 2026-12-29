import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture, sampleBrief } from './fixtures.ts'
import { command, type IntakeCommand } from '../packages/contracts/commands.ts'
import { receive, triage } from '../apps/server/intake.ts'
import { Problem } from '../apps/server/errors.ts'

test('a redelivery is inert, selection links once, and source text survives triage', (t) => {
  const { project, member, store } = fixture(t)
  const apply = (c: IntakeCommand) =>
    store.atomic(() => triage({ store, project, member: member('product') }, c))
  const receiveOnce = () =>
    store.atomic(() =>
      receive(store, project.id, {
        source: 'feishu',
        externalId: 'M1',
        author: 'A',
        text: '请增加导出',
        origin: 'Ops',
      }),
    )
  const first = receiveOnce()
  assert.deepEqual(receiveOnce(), { id: first.id, duplicate: true })
  const second = apply({ type: 'intake.add', text: '核对账单' })
  const linked = apply({
    type: 'requirement.create',
    value: sampleBrief,
    items: [first.id, second.id],
  })
  assert.equal(linked.id, 'ONE-1')
  assert.equal(store.list('ONE', 'intake', { requirement: linked.id }).length, 2)
  assert.equal(store.get('ONE', 'intake', first.id).text, '请增加导出')
  assert.equal(receiveOnce().duplicate, true)
  const third = apply({ type: 'intake.add', text: '第三条' })
  assert.throws(
    () => apply({ type: 'requirement.create', value: sampleBrief, items: [third.id, first.id] }),
    Problem,
  )
  assert.equal(store.get('ONE', 'intake', third.id).state, 'pending')
  assert.equal(store.count('ONE', 'requirement'), 1)
  assert.equal(
    apply({ type: 'intake.link', id: 'ONE-1', version: 1, items: [third.id] }).version,
    2,
  )
  assert.equal(store.list('ONE', 'intake', { requirement: linked.id }).length, 3)
})
test('triage is role-bound, reversible for noise, and never accepts injected fields', (t) => {
  const { store, project, member } = fixture(t)
  const apply = (c: IntakeCommand, as = member('product')) =>
    store.atomic(() => triage({ store, project, member: as }, c))
  const first = apply({ type: 'intake.add', text: 'hello' })
  const dismiss = { type: 'intake.dismiss' as const, items: [first.id], reason: 'out of scope' }
  assert.throws(() => apply(dismiss, member('viewer')), Problem)
  apply(dismiss)
  assert.equal(store.get('ONE', 'intake', first.id).reason, 'out of scope')
  apply({ type: 'intake.restore', items: [first.id] })
  assert.equal(store.get('ONE', 'intake', first.id).state, 'pending')
  assert.throws(
    () =>
      apply({
        type: 'requirement.create',
        items: [],
        value: { ...sampleBrief, owner: 'stranger' },
      }),
    Problem,
  )
  assert.equal(
    command.safeParse({
      type: 'requirement.create',
      items: [],
      value: { ...sampleBrief, stage: 'done' },
    }).success,
    false,
  )
  assert.equal(command.safeParse({ ...dismiss, items: [first.id, first.id] }).success, false)
  assert.equal(command.safeParse({ ...dismiss, reason: '  ' }).success, false)
})
