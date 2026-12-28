import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { hash } from '../apps/deployer/runtime/bundles.ts'
import { containerRecovery } from '../apps/deployer/runtime/reconcile.ts'
import { Conflict } from '../apps/deployer/journal.ts'
import {
  id,
  interrupt,
  machine,
  official,
  stage,
  standby,
  signal,
  type Machine,
} from './container-fixture.ts'
import { rollback, secrets } from './deployer-fixture.ts'
import { priorDigest } from './runtime-fixture.ts'

const preview = (m: Machine, attempt = m.job.attempt) =>
  containerRecovery({ ...m, attempt }).preview()
const actions = [
  'return-candidate-to-stage',
  'return-original-name',
  'start-original',
  'park-candidate',
]

for (const kind of ['docker', 'podman'] as const) {
  test(
    kind + ' previews all four switch boundaries using only fixed read operations',
    async (t) => {
      for (let edge = 1; edge <= 4; edge++) {
        const m = await machine(t, kind)
        const entry = await interrupt(m, edge)
        const count = m.calls.length
        const candidate = m.slots.get(edge === 4 ? official : stage)!
        const plan = await preview(m)
        assert.deepEqual(plan.decision, { action: 'restore', steps: actions.slice(-edge) })
        assert.ok('approval' in plan)
        const { approval, ...evidence } = plan
        assert.equal(approval, hash(JSON.stringify(evidence)))
        assert.deepEqual(await preview(m), plan)
        for (const secret of [candidate.id, m.original.id, ...Object.values(secrets())])
          assert.ok(!JSON.stringify(plan).includes(secret))
        assert.deepEqual(m.journal.active(), entry)
        assert.equal(m.reports.length, 0)
        assert.ok(
          m.calls
            .slice(count)
            .every((args) => args[0] === 'container' && ['ls', 'inspect'].includes(args[1]!)),
        )
        assert.equal(edge === 3, plan.slots.official === null)
      }
    },
  )
  test(
    kind + ' refuses untracked creation and start uncertainty and can only observe activation',
    async (t) => {
      for (const edge of [0, 5, 6]) {
        const m = await machine(t, kind)
        await interrupt(m, edge)
        const plan = await preview(m)
        assert.equal(plan.decision.action, edge === 6 ? 'observe' : 'manual-review')
        assert.ok(!('approval' in plan))
      }
    },
  )
}
test('inspection fails closed on incomplete or substituted evidence without revealing manager data', async (t) => {
  const m = await machine(t)
  await interrupt(m, 3)
  const staged = m.slots.get(stage)!
  const changed = [
    { id: id() },
    { owner: 'private-label' },
    { mounts: '1' },
    { status: 'paused' },
    { since: 'not-a-timestamp' },
    { digest: priorDigest },
    { since: m.original.since },
    { status: 'exited', since: m.original.since },
  ]
  for (const different of changed) {
    m.slots.set(stage, { ...staged, ...different })
    const plan = await preview(m)
    assert.equal(plan.decision.action, 'manual-review')
    assert.ok(!('approval' in plan))
    assert.ok(!JSON.stringify(plan).includes('private-label'))
  }
  m.slots.delete(stage)
  assert.equal((await preview(m)).decision.action, 'manual-review')
  m.slots.set(stage, staged)
  m.controls.ambiguous = true
  assert.equal((await preview(m)).decision.action, 'manual-review')
  m.controls.ambiguous = false
  m.slots.set(official, { ...m.original, id: id() })
  assert.equal((await preview(m)).decision.action, 'manual-review')
  m.slots.delete(official)
  m.slots.get(standby)!.status = 'running'
  assert.equal((await preview(m)).decision.action, 'manual-review')
  assert.equal(m.reports.length, 0)
})
test('wrong targets and unrelated attempts fail before any container lookup', async (t) => {
  const m = await machine(t)
  const attempt = m.job.attempt
  await assert.rejects(preview(m), Conflict)
  await interrupt(m, 2)
  const count = m.calls.length
  await assert.rejects(preview(m, randomUUID()), Conflict)
  assert.throws(
    () => containerRecovery({ ...m, attempt, profile: { ...m.profile, name: 'other' } }),
    Conflict,
  )
  assert.throws(
    () => containerRecovery({ ...m, attempt, spec: { ...m.spec, environment: 'staging' } }),
    Conflict,
  )
  assert.equal(m.calls.length, count)
})
test('legacy journal remains readable with no authority to restore', async (t) => {
  const m = await machine(t)
  const entry = await interrupt(m, 6)
  delete entry.host!.container
  m.journal.db
    .prepare('UPDATE attempts SET body=? WHERE attempt=?')
    .run(JSON.stringify(entry), m.job.attempt)
  m.restart()
  const plan = await preview(m)
  assert.equal(plan.checkpoint, 'legacy')
  assert.equal(plan.decision.action, 'manual-review')
  assert.ok(!('approval' in plan))
  assert.equal((await m.recover()).report?.success, true)
})
test('an interrupted rollback never proposes restarting the release being rolled back', async (t) => {
  const m = await machine(t)
  assert.equal((await m.accept().start!(signal)).report?.success, true)
  const reversed = rollback(m.job)
  await interrupt(m, 3, reversed)
  const plan = await preview(m, reversed.attempt)
  assert.equal(plan.operation, 'rollback')
  assert.equal(plan.decision.action, 'manual-review')
  assert.ok(!('approval' in plan))
})
