import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import {
  chmodSync,
  linkSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { initialize } from '../apps/server/instance.ts'
import { snapshot, restore } from '../apps/server/recovery.ts'
import { Store } from '../apps/server/store.ts'
import { acquireLease } from '../packages/contracts/lease.ts'
import { collectReport } from '../scripts/support-collect.ts'
import { databaseReport, supportedSchema } from '../scripts/support-report.ts'

function fixture(t: TestContext) {
  const base = mkdtempSync(join(tmpdir(), 'vo-intake-support-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const paths = initialize({
    directory: join(base, 'Private %?# 实例'),
    project: 'CANARY',
    name: 'Private',
    owner: 'Private Owner',
  })
  return { base, ...paths, path: join(paths.data, 'delivery.sqlite') }
}

function records(store: Store) {
  let next = 1
  const statement = store.db.prepare(
    "INSERT INTO records(project,kind,id,version,updated,body) VALUES('CANARY',?,?,1,?,?)",
  )
  return (kind: string, values: Record<string, unknown>, ago = 0) => {
    const id = 'CANARY-' + next++
    const at = new Date(Date.now() - ago).toISOString()
    const body = {
      ...values,
      id,
      version: 1,
      updatedAt: at,
      createdAt: at,
      title: 'Private Business',
      requirement: 'CANARY-' + id,
    }
    statement.run(kind, id, at, JSON.stringify(body))
    return id
  }
}

function contents(data: string) {
  return Object.fromEntries(readdirSync(data).map((name) => [name, readFileSync(join(data, name))]))
}

test('support sees committed WAL changes during a write and leaves the database and side files intact', (t) => {
  const f = fixture(t)
  const store = new Store(f.path)
  try {
    assert.equal(store.db.prepare('PRAGMA user_version').get()?.user_version, supportedSchema)
    const add = records(store)
    add('run', { status: 'queued' }, 16 * 60_000)
    add('run', { status: 'queued' })
    add('run', { status: 'failed' })
    add('run', { status: 'interrupted' })
    const live = add('run', { status: 'running' })
    const expired = add('run', { status: 'cancelling' })
    add('run', { status: 'running' })
    const lease = store.db.prepare("INSERT INTO leases VALUES('CANARY',?,'Private Token',?)")
    lease.run(live, Date.now() + 86400_000)
    lease.run(expired, Date.now() - 60_000)
    add('intake', { state: 'pending' })
    add('incident', { status: 'open', severity: 'warning' })
    add('incident', { status: 'acknowledged', severity: 'critical' })
    add('incident', { status: 'resolved', severity: 'critical' })
    add('delivery', { status: 'queued' })
    add('delivery', { status: 'failed' })
    add('feedback', { status: 'unknown' })
    for (const [stage, state] of [
      ['release', 'waiting'],
      ['observation', 'uncertain'],
      ['done', 'uncertain'],
    ])
      add('requirement', { stage, releases: [{ attempts: [{ state: 'uncertain' }, { state }] }] })
    store.db
      .prepare(
        "INSERT INTO audit(project,type,actor,note,subject,at) VALUES('CANARY','event','Private Name','Private Note','Private ID',?)",
      )
      .run(new Date(Date.now() - 2 * 86400_000).toISOString())
    store.db.exec('BEGIN IMMEDIATE')
    add('delivery', { status: 'failed' })
    const bytes = contents(f.data)
    assert.ok(bytes['delivery.sqlite-wal']?.length)
    const report = collectReport(f.dir)
    assert.deepEqual(contents(f.data), bytes)
    assert.equal(report.configuration.state, 'ready')
    assert.doesNotMatch(JSON.stringify(report), /Private|CANARY|项目|实例/)
    const db = report.database
    assert.ok(db.state === 'ready')
    assert.equal(db.mode, 'wal')
    assert.deepEqual(db.audit, { events: 1, latest: 'within7d' })
    assert.deepEqual(db.work, {
      pendingIntake: 1,
      queuedRuns: 2,
      queuedAtLeast15m: 1,
      activeRuns: 3,
      runsWithoutLease: 2,
      failedRuns: 1,
      interruptedRuns: 1,
      openIncidents: 2,
      criticalOpenIncidents: 1,
      pendingDeliveries: 1,
      failedDeliveries: 1,
      unknownFeedback: 1,
      unsettledDeployments: 2,
      uncertainDeployments: 1,
    })
    assert.equal(
      databaseReport.safeParse({ ...db, work: { ...db.work, uncertainDeployments: 4 } }).success,
      false,
    )
    store.db.exec('ROLLBACK')
  } finally {
    store.close()
  }
  const before = contents(f.data)
  assert.deepEqual(Object.keys(before), ['delivery.sqlite'])
  chmodSync(f.path, 0o400)
  chmodSync(f.data, 0o500)
  try {
    const db = collectReport(f.dir).database
    assert.ok(db.state === 'ready')
    assert.equal(db.mode, 'standalone')
    assert.equal(db.work.failedDeliveries, 1)
    assert.deepEqual(contents(f.data), before)
  } finally {
    chmodSync(f.data, 0o700)
    chmodSync(f.path, 0o600)
  }
})

test('a restricted live directory retains its service lease and open WAL', (t) => {
  const f = fixture(t)
  const lease = acquireLease(join(f.data, 'service.lock.sqlite'))
  const store = new Store(f.path)
  try {
    records(store)('intake', { state: 'pending' })
    const before = contents(f.data)
    for (const file of Object.keys(before)) chmodSync(join(f.data, file), 0o400)
    chmodSync(f.data, 0o500)
    const db = collectReport(f.dir).database
    assert.ok(db.state === 'ready')
    assert.equal(db.mode, 'wal')
    assert.equal(db.work.pendingIntake, 1)
    assert.deepEqual(db.audit, { events: 0, latest: 'none' })
    assert.deepEqual(contents(f.data), before)
    assert.equal(lease.isTransaction, true)
  } finally {
    chmodSync(f.data, 0o700)
    for (const file of readdirSync(f.data)) chmodSync(join(f.data, file), 0o600)
    store.close()
    lease.close()
  }
})

test('a restored test instance reports real reconciliation holds without replaying work', async (t) => {
  const f = fixture(t)
  const store = new Store(f.path)
  const backup = join(f.base, 'backup')
  try {
    const add = records(store)
    add('run', { status: 'queued' })
    add('delivery', { status: 'sending' })
    add('feedback', { status: 'sending' })
    add('monitor', { control: 1, streak: 1 })
    add('requirement', {
      stage: 'release',
      owner: 'Private Owner',
      tasks: [],
      releases: [{ attempts: [{ state: 'pending', id: 'CANARY_RELEASE' }] }],
    })
    await snapshot(f.data, backup)
  } finally {
    store.close()
  }
  const root = join(f.base, 'restored')
  const data = join(root, 'data')
  const { held } = await restore(backup, data)
  const before = contents(data)
  const report = collectReport(root)
  assert.equal(report.configuration.state, 'missing')
  const db = report.database
  assert.ok(db.state === 'ready')
  assert.equal(db.audit.latest, 'within24h')
  assert.deepEqual(db.recovery, {
    markers: 1,
    interruptedRuns: held.runs,
    pausedMonitors: held.monitors,
    heldDeliveries: held.deliveries - held.feedback,
  })
  assert.equal(db.recovery.heldDeliveries, 1)
  assert.equal(db.work.unknownFeedback, held.feedback)
  assert.equal(db.work.uncertainDeployments, held.releases)
  assert.equal(db.work.activeRuns, 0)
  assert.equal(db.work.queuedRuns, 0)
  assert.equal(db.work.pendingDeliveries, 0)
  assert.deepEqual(contents(data), before)
})

test('older and newer databases report only their version without starting migrations', (t) => {
  const f = fixture(t)
  for (const schema of [supportedSchema - 1, supportedSchema + 1]) {
    const db = new DatabaseSync(f.path)
    db.exec('PRAGMA user_version=' + schema)
    db.close()
    const before = contents(f.data)
    assert.deepEqual(collectReport(f.dir).database, { state: 'unsupported', schema })
    assert.deepEqual(contents(f.data), before)
  }
})

test('damaged, empty, incomplete and linked storage cannot produce invented zero counts', (t) => {
  const f = fixture(t)
  const check = (state: string) => {
    const before = contents(f.data)
    const report = collectReport(f.dir)
    assert.deepEqual(report.database, { state })
    assert.equal(report.configuration.state, 'ready')
    assert.deepEqual(contents(f.data), before)
  }
  check('missing')
  writeFileSync(f.path, '')
  check('empty')
  writeFileSync(f.path, 'Private Damaged File')
  check('unreadable')
  writeFileSync(f.path + '-wal', 'orphan')
  check('incomplete')
  writeFileSync(f.path + '-shm', 'incomplete')
  check('incomplete')
  rmSync(f.path + '-shm')
  rmSync(f.path + '-wal')
  writeFileSync(f.path + '-journal', 'journal')
  check('incomplete')
  rmSync(f.path + '-journal')
  symlinkSync(f.path, f.path + '-shm')
  check('unsafe')
  rmSync(f.path + '-shm')
  linkSync(f.path, join(f.base, 'other'))
  check('unsafe')
})
