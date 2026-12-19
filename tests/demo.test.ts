import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { demoConfig, seedDemo } from '../apps/server/demo.ts'
import { iterationDetails, availableWork } from '../apps/server/iteration-views.ts'
import { notificationQuery } from '../packages/contracts/notifications.ts'
import { notifications } from '../apps/server/notifications.ts'
import { Store } from '../apps/server/store.ts'
import { stages } from '../packages/contracts/model.ts'

test('demo data uses normal gates, is isolated and never invents SDK execution', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'demo-'))
  const file = join(dir, 'demo.sqlite')
  const config = demoConfig('http://127.0.0.1:4317')
  seedDemo(file, config)
  seedDemo(file, config)
  const store = new Store(file)
  t.after(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  assert.deepEqual(
    store
      .list('VO', 'requirement')
      .map((i) => i.stage)
      .sort(),
    [...stages].sort(),
  )
  const comparison = store.get('VO', 'requirement', 'VO-127')
  assert.equal(comparison.stage, 'review')
  assert.equal(comparison.designs.length, 2)
  assert.equal(comparison.decisions[0]?.outcome, 'return')
  assert.equal(comparison.decisions[0]?.designRevision, 1)
  const [first, second] = comparison.designs
  assert.equal(first?.submittedPlan?.[1]?.title, '提交前提示地址缺项')
  assert.deepEqual(second?.submittedPlan?.[1]?.criterionIndices, [0, 1])
  assert.equal(second?.verification?.verdict, 'pass')
  const plans = store.list('VO', 'iteration')
  assert.equal(plans.length, 2)
  const current = plans.find((s) => s.items.length > 0)!
  const project = config.projects[0]!
  const ctx = { project, member: project.members[0]!, store }
  const feed = notifications(ctx, notificationQuery.parse({}))
  assert.deepEqual(
    new Set(feed.items.map((n) => n.source.kind)),
    new Set(['assignment', 'review', 'deadline', 'clarification', 'following', 'incident']),
  )
  assert.ok(
    feed.items.some(
      (n) =>
        n.source.kind === 'following' &&
        n.requirement === 'VO-121' &&
        n.source.event === 'incident.report',
    ),
  )
  assert.equal(
    notifications({ ...ctx, project: config.projects[1]! }, notificationQuery.parse({})).total,
    0,
  )
  const notices = feed.items.filter(
    (n) => n.source.kind === 'incident' && n.requirement === 'VO-128',
  )
  assert.deepEqual(notices.map((n) => n.source.kind === 'incident' && n.source.event).sort(), [
    'action',
    'verify',
  ])
  const recovered = store.list('VO', 'incident').find((i) => i.requirement === 'VO-128')!
  assert.equal(recovered.status, 'resolved')
  assert.equal(recovered.review?.pending, 2)
  assert.equal(store.count('VO', 'incident'), 2)
  const report = iterationDetails(ctx, current.id)
  assert.equal(report.plan.total, 6)
  assert.equal(report.plan.delivered, 1)
  assert.deepEqual(report.rows.find((row) => row.id === 'VO-123')!.risks, ['questions'])
  assert.ok(report.rows.find((row) => row.id === 'VO-121')!.risks.includes('observation'))
  assert.equal(availableWork(ctx, { offset: 0, q: '' }).total, 3)
  assert.equal(store.count('LAB', 'iteration'), 0)
  const closed = store.get('VO', 'requirement', 'VO-120')
  const archive = store.get('VO', 'evidence', closed.id)
  assert.equal(closed.version, archive.snapshot.requirement.version)
  assert.equal(closed.updatedAt, archive.snapshot.closure.at)
  const signed = store.get('VO', 'requirement', 'VO-128').designs[0]!
  assert.equal(signed.screens?.length, 3)
  assert.equal(signed.verification?.report.checked, 24)
  const draft = store.get('VO', 'requirement', 'VO-125').designs[0]!
  assert.equal(draft.screens?.length, 2)
  assert.equal(draft.verification, undefined)
  assert.equal(store.count('VO', 'run'), 0)
  assert.equal(store.count('LAB', 'requirement'), 0)
  assert.equal(store.count('VO', 'intake', 'pending'), 3)
  assert.ok(!config.projects.some((p) => p.runnerKey || p.bot || p.subscriptions.length))
})
