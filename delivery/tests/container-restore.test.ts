import test from 'node:test'
import assert from 'node:assert/strict'
import { hash } from '../apps/deployer/runtime/bundles.ts'
import { containerRecovery } from '../apps/deployer/runtime/reconcile.ts'
import { Conflict } from '../apps/deployer/journal.ts'
import {
  machine,
  interrupt,
  id,
  official,
  stage,
  standby,
  type Machine,
} from './container-fixture.ts'
import { rollback } from './deployer-fixture.ts'

function recovery(m: Machine) {
  return containerRecovery({ ...m, attempt: m.job.attempt })
}
async function approval(m: Machine) {
  const report = await recovery(m).preview()
  assert.ok('approval' in report)
  return report.approval
}
const actions = ['rename:' + stage, 'rename:' + official, 'start', 'rename:' + standby]

for (const kind of ['docker', 'podman'] as const) {
  test(
    kind + ' restores only the original without any automatic receipt or restart of the candidate',
    async (t) => {
      for (let edge = 1; edge <= 4; edge++) {
        const m = await machine(t, kind)
        await interrupt(m, edge)
        const count = m.writes.length
        const candidate = m.slots.get(edge === 4 ? official : stage)!
        const digest = await approval(m)
        const result = await recovery(m).restore(digest)
        assert.equal(result.decision.action, 'check-original')
        assert.equal(result.reviews.length, 1)
        assert.equal(result.reviews[0]!.approval, digest)
        assert.equal(result.reviews[0]!.uid, process.geteuid!())
        assert.deepEqual(m.writes.slice(count), actions.slice(-edge))
        assert.equal(m.slots.get(official), m.original)
        assert.equal(m.original.status, 'running')
        assert.equal(m.slots.get(standby), candidate)
        assert.equal(candidate.status, 'created')
        assert.ok(!m.slots.has(stage))
        assert.equal(m.reports.length, 0)
        assert.equal((await m.recover()).state, 'uncertain')
        assert.equal(m.reports.length, 0)
        await assert.rejects(recovery(m).restore(digest), Conflict)
        m.restart()
        const settled = await m.recover(true)
        assert.equal(settled.state, 'settled')
        assert.equal(settled.report?.success, false)
        assert.match(m.reports[0]!.evidence, /restored original/)
        assert.equal(m.accept().start, undefined)
        assert.equal((await m.recover(true)).state, 'settled')
        assert.equal(m.reports.length, 1)
        assert.deepEqual(m.writes.slice(count), actions.slice(-edge))
        await assert.rejects(recovery(m).preview(), Conflict)
      }
    },
  )
  test(
    kind + ' requires a fresh digest after every partial or unacknowledged restoration',
    async (t) => {
      for (const step of actions) {
        const m = await machine(t, kind)
        await interrupt(m, 4)
        const count = m.writes.length
        const digest = await approval(m)
        m.controls.after = (op) => {
          if (op === step) throw Error('lost reply')
        }
        await assert.rejects(recovery(m).restore(digest), /lost reply/)
        m.controls.after = () => {}
        assert.deepEqual(m.writes.slice(count), actions.slice(0, actions.indexOf(step) + 1))
        m.restart()
        await assert.rejects(recovery(m).restore(digest), Conflict)
        if (step !== actions.at(-1)) {
          const next = await approval(m)
          assert.notEqual(next, digest)
          const result = await recovery(m).restore(next)
          assert.deepEqual(
            result.reviews.map((r) => r.approval),
            [digest, next],
          )
        }
        assert.deepEqual(m.writes.slice(count), actions)
        assert.equal(m.reports.length, 0)
        assert.equal((await m.recover(true)).report?.success, false)
      }
    },
  )
}

test('review is consumed before the first operation, including a failed first call', async (t) => {
  const m = await machine(t)
  await interrupt(m, 3)
  const digest = await approval(m)
  m.controls.before = () => {
    const intent = m.journal.active()!.host!.container!
    assert.equal(intent.phase, 'staged')
    assert.equal(intent.reviews?.[0]?.approval, digest)
    throw Error('manager unavailable')
  }
  await assert.rejects(recovery(m).restore(digest), /manager unavailable/)
  m.restart()
  m.controls.before = () => {}
  await assert.rejects(recovery(m).restore(digest), Conflict)
  assert.notEqual(await approval(m), digest)
  assert.equal(m.reports.length, 0)
})
test('approval is bound to the attempt, slot state, identity and exact start time', async (t) => {
  const m = await machine(t)
  await interrupt(m, 2)
  const digest = await approval(m)
  const prior = m.writes.slice()
  await assert.rejects(recovery(m).restore('bad'), Conflict)
  await assert.rejects(recovery(m).restore(hash('wrong')), Conflict)
  m.original.since = '2026-05-01T00:01:00Z'
  await assert.rejects(recovery(m).restore(digest), Conflict)
  const updated = await approval(m)
  m.original.status = 'running'
  await assert.rejects(recovery(m).restore(updated), Conflict)
  const changed = await approval(m)
  m.slots.get(stage)!.id = id()
  await assert.rejects(recovery(m).restore(changed), Conflict)
  assert.deepEqual(m.writes, prior)
  assert.equal((await recovery(m).preview()).reviews.length, 0)
})
test('stop on slot drift between two manager operations', async (t) => {
  const m = await machine(t)
  await interrupt(m, 4)
  const digest = await approval(m)
  const count = m.writes.length
  m.controls.after = () => {
    m.original.id = id()
  }
  await assert.rejects(recovery(m).restore(digest), Conflict)
  assert.deepEqual(m.writes.slice(count), ['rename:' + stage])
  assert.equal(m.reports.length, 0)
})
test('manual confirmation verifies the parked candidate, baseline image and readiness before a receipt', async (t) => {
  const m = await machine(t)
  await interrupt(m, 2)
  await recovery(m).restore(await approval(m))
  const parked = m.slots.get(standby)!
  m.slots.set(standby, { ...parked, id: id() })
  assert.equal((await m.recover(true)).state, 'uncertain')
  m.slots.set(standby, parked)
  m.controls.available = false
  assert.equal((await m.recover(true)).state, 'uncertain')
  m.controls.available = true
  m.controls.healthy = false
  assert.equal((await m.recover(true)).state, 'uncertain')
  m.controls.healthy = true
  assert.equal(m.reports.length, 0)
  const writes = m.writes.slice()
  m.controls.callback = false
  assert.equal((await m.recover(true)).state, 'receipt')
  m.controls.callback = true
  m.restart()
  assert.equal((await m.recover()).state, 'settled')
  assert.equal(m.reports.length, 2)
  assert.deepEqual(m.reports[0], m.reports[1])
  assert.deepEqual(m.writes, writes)
  const reverse = await m.accept(rollback(m.job)).start!(new AbortController().signal)
  assert.equal(reverse.report?.success, false)
  assert.deepEqual(m.writes, writes)
})
test('old approvals cannot authorize a different attempt or a potentially started candidate', async (t) => {
  const source = await machine(t)
  await interrupt(source, 4)
  const digest = await approval(source)
  for (const edge of [0, 1, 4, 5, 6]) {
    const m = await machine(t)
    await interrupt(m, edge)
    const count = m.writes.length
    await assert.rejects(recovery(m).restore(digest), Conflict)
    assert.equal(m.writes.length, count)
    assert.equal(m.reports.length, 0)
  }
})
