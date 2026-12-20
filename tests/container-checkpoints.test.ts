import test from 'node:test'
import assert from 'node:assert/strict'
import { hash } from '../apps/deployer/runtime/bundles.ts'
import { Conflict } from '../apps/deployer/journal.ts'
import { rollback } from './deployer-fixture.ts'
import { priorDigest, nextDigest } from './runtime-fixture.ts'
import { machine, id, official, signal, stage, standby } from './container-fixture.ts'

for (const kind of ['docker', 'podman'] as const) {
  test(
    kind + ' commits container identities before stopping and start intent before activation',
    async (t) => {
      const m = await machine(t, kind)
      const checkpoints: string[] = []
      m.controls.before = (op) => {
        const container = m.journal.active()?.host?.container
        checkpoints.push(op + '/' + container?.phase)
        if (container && container.phase !== 'preparing') {
          const row = m.slots.get(stage) ?? m.slots.get(official)
          assert.equal(container.identity, hash(row!.id))
        }
      }
      assert.equal((await m.accept().start!(signal)).state, 'settled')
      assert.deepEqual(checkpoints, [
        'create/preparing',
        'stop/staged',
        'rename:' + standby + '/staged',
        'rename:' + official + '/staged',
        'start/starting',
      ])
      assert.deepEqual(
        m.reports.map((r) => r.success),
        [true],
      )
      const entry = m.journal.get(m.job.attempt)!
      assert.equal(entry.appliedIdentity, hash(m.slots.get(official)!.id))
      assert.ok(!JSON.stringify(entry).includes(m.original.id))
      assert.ok(!JSON.stringify(entry).includes(m.slots.get(official)!.id))
      assert.equal(m.accept().start, undefined)
      m.controls.before = () => {}
      const reversed = await m.accept(rollback(m.job)).start!(signal)
      assert.equal(reversed.report?.success, true)
      assert.equal(m.slots.get(official)?.digest, priorDigest)
    },
  )
  test(kind + ' lost activation response recovers only a started matching identity', async (t) => {
    const m = await machine(t, kind)
    m.controls.after = (op) => {
      if (op === 'start') throw Error('lost response')
    }
    assert.equal((await m.accept().start!(signal)).state, 'uncertain')
    const candidate = m.slots.get(official)!
    const exact = candidate.id
    const writes = m.writes.slice()
    m.restart()
    candidate.id = id()
    assert.equal((await m.recover()).state, 'uncertain')
    candidate.id = exact
    assert.equal((await m.recover()).state, 'settled')
    assert.deepEqual(
      m.reports.map((r) => r.success),
      [true],
    )
    assert.deepEqual(m.writes, writes)
  })
  test(kind + ' start intent with an unstarted result stays uncertain', async (t) => {
    const m = await machine(t, kind)
    m.controls.before = (op) => {
      if (op === 'start') throw Error('not acknowledged')
    }
    const entry = await m.accept().start!(signal)
    assert.equal(entry.host?.container?.phase, 'starting')
    m.restart()
    assert.equal(m.slots.get(official)?.status, 'created')
    assert.equal((await m.recover()).state, 'uncertain')
    assert.equal((await m.recover(true)).state, 'uncertain')
    assert.equal(m.reports.length, 0)
  })
}
test('container journal enforces order, identity and compare-and-swap on persisted writes', async (t) => {
  const m = await machine(t)
  const j = m.journal
  const entry = j.reserve(m.job).entry
  const original = hash(m.original.id)
  const candidate = hash(id())
  const applying = j.move(entry, {
    state: 'applying',
    host: { previous: priorDigest, identity: original, next: nextDigest },
  })
  assert.throws(() => j.checkpoint(applying, 'starting', candidate), Conflict)
  assert.throws(() => j.checkpoint(applying, 'staged', original), Conflict)
  assert.throws(() => j.checkpoint(applying, 'staged', 'invalid'), Conflict)
  const staged = j.checkpoint(applying, 'staged', candidate)
  assert.throws(() => j.checkpoint(applying, 'staged', candidate), Conflict)
  assert.throws(() => j.checkpoint(staged, 'starting', hash(id())), Conflict)
  const starting = j.checkpoint(staged, 'starting', candidate)
  assert.throws(() => j.checkpoint(starting, 'starting', candidate), Conflict)
  m.restart()
  assert.equal(JSON.stringify(m.journal.active()), JSON.stringify(starting))
})
test('an invalid or untracked stage never stops the service', async (t) => {
  const m = await machine(t)
  m.controls.after = (op) => {
    if (op === 'create') m.slots.get(stage)!.status = 'paused'
  }
  const entry = await m.accept().start!(signal)
  assert.equal(entry.host?.container?.phase, 'preparing')
  assert.equal(entry.state, 'uncertain')
  assert.deepEqual(m.writes, ['create'])
  assert.equal((await m.recover(true)).state, 'uncertain')
  assert.equal(m.reports.length, 0)
})
