import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../apps/server/store.ts'
import { demoConfig, seedDemo } from '../apps/server/demo.ts'
import { snapshot, restore, checkSnapshot } from '../apps/server/recovery.ts'
import { releaseCommand } from '../apps/server/releases.ts'
import { holder } from '../apps/server/environments.ts'
import { Runs } from '../apps/server/runs.ts'
import { Plugins } from '../apps/server/plugins.ts'

test('a live snapshot restores without replaying SDK, pipeline or subscription work', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vibe-snapshot-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const data = join(root, 'source'),
    from = join(root, 'archive'),
    to = join(root, 'restored')
  const db = join(data, 'delivery.sqlite')
  const config = demoConfig('http://127.0.0.1:4317')
  seedDemo(db, config)
  const store = new Store(db)
  const project = config.projects[0]!,
    p = project.id
  project.runnerKey = 'FAKE'
  project.subscriptions = [
    {
      name: 'Events',
      id: 'sub',
      events: ['run'],
      url: 'https://invalid.example',
      signingKey: 'UNUSED',
    },
  ]
  const ctx = { store, project, member: project.members[0]! }
  new Plugins(config, store)
  const runs = new Runs(store)
  const claim = () => runs.claim(project, 'worker', ['codex'])
  const current = () => store.get(p, 'requirement', 'VO-122')
  const ref = () => ({ id: current().id, version: current().version })
  try {
    claim()
    store.atomic(() => {
      releaseCommand(ctx, {
        type: 'release.decide',
        ...ref(),
        outcome: 'return',
        reason: 'Choose the free target',
      })
      store.insert(p, 'feedback', {
        status: 'sending',
        source: 'test',
        target: 'group',
        message: 'status',
        attempts: 1,
        actor: 'test',
        request: 'req',
        title: 'progress',
        requirement: 'VO-122',
      })
      releaseCommand(ctx, {
        type: 'release.plan',
        ...ref(),
        environment: 'trial',
        artifact: 'v2',
        fallback: 'v1',
        strategy: 'test',
      })
      releaseCommand(ctx, {
        type: 'release.decide',
        ...ref(),
        outcome: 'approve',
        reason: 'checked',
      })
      releaseCommand(ctx, { type: 'release.dispatch', ...ref() })
      runs.command(ctx, {
        type: 'run.queue',
        id: 'VO-123',
        version: store.get(p, 'requirement', 'VO-123').version,
        role: 'analyst',
        engine: 'codex',
      })
    })
    const job = claim()!
    const before = store.history(p)[0]!.seq
    const meta = await snapshot(data, from)
    assert.equal(meta.lastEvent, before)
    assert.deepEqual(readdirSync(from).sort(), ['delivery.sqlite', 'manifest.json'])
    await assert.rejects(snapshot(data, from), /EEXIST/)
    const trial = await checkSnapshot(from, 'drill', { scratch: root })
    const restored = await restore(from, to)
    assert.deepEqual(restored, trial.recovered)
    assert.equal(restored.held.feedback, 1)
    assert.equal(restored.held.runs, 1)
    assert.equal(restored.held.releases, 1)
    assert.equal(restored.held.deliveries, 3)
    assert.deepEqual(readdirSync(to), ['delivery.sqlite'])
    await assert.rejects(restore(from, to), /EEXIST/)
    const copy = new Store(join(to, 'delivery.sqlite'))
    try {
      assert.equal(copy.history(p)[0]?.type, 'instance.restored')
      assert.equal(holder(copy, p, 'trial')?.requirement, 'VO-122')
      assert.equal(holder(copy, p, 'preview')?.requirement, 'VO-121')
      assert.equal(copy.get(p, 'run', job.id).status, 'interrupted')
      assert.equal(copy.db.prepare('SELECT * FROM leases').get(), undefined)
      assert.equal(copy.db.prepare('SELECT * FROM run_context').get(), undefined)
      assert.equal(copy.count(p, 'delivery', 'failed'), 2)
      assert.equal(copy.count(p, 'feedback', 'unknown'), 1)
      assert.equal(
        copy.get(p, 'requirement', 'VO-122').releases.at(-1)?.attempts.at(-1)?.state,
        'uncertain',
      )
      assert.equal(store.get(p, 'run', job.id).status, 'running')
      assert.equal(current().releases.at(-1)?.attempts.at(-1)?.state, 'waiting')
    } finally {
      copy.close()
    }
    appendFileSync(join(from, 'delivery.sqlite'), 'corruption')
    await assert.rejects(restore(from, join(root, 'refused')), /checksum/)
  } finally {
    store.close()
  }
})
