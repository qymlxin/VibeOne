import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Monitors, monitorView } from '../apps/server/monitor.ts'
import { Store } from '../apps/server/store.ts'
import { Probes } from '../apps/server/probes.ts'
import { Runs } from '../apps/server/runs.ts'
import { metrics } from '../apps/server/metrics.ts'
import { executeCommand } from '../apps/server/commands.ts'
import { snapshot, restore } from '../apps/server/recovery.ts'
import { fixture, loopback } from './fixtures.ts'
import type { Permission, Probe } from '../packages/contracts/model.ts'

const rule = {
  id: 'probe',
  interval: 30,
  failures: 3,
  recoveries: 2,
  severity: 'critical',
} as const
function setup(t: TestContext) {
  let now = Date.parse('2026-11-01T08:00:00Z')
  const clock = () => new Date(now).toISOString()
  const f = fixture(t, { monitors: [rule] }, clock)
  const { store, config, project, member } = f
  const ctx = (role: Permission = 'operator') => ({ store, project, member: member(role) })
  const runs = new Runs(store)
  const apply = (c: object, role: Permission = 'operator', key: string = crypto.randomUUID()) =>
    executeCommand(ctx(role), runs, key, c)
  const view = () => monitorView(store, project, rule.id)!
  const advance = (seconds = 30) => {
    now += seconds * 1000
  }
  let count = 0
  let status: Probe['status'] = 'healthy'
  const scheduler = new Monitors(store, config, {
    scheduled: async () => {
      count++
      return { status, summary: 'Local status ' + status, latencyMs: 3 }
    },
  })
  const tick = async (s: Probe['status'], seconds = 30) => {
    advance(seconds)
    status = s
    scheduler.tick()
    scheduler.tick()
    await scheduler.drain()
  }
  const command = () => ({ id: rule.id, fingerprint: view().fingerprint, version: view().control })
  return { ...f, view, command, tick, apply, ctx, clock, advance, runs, count: () => count }
}
test('scheduled failures and missing data debounce, open one incident, survive acknowledgement and close after a sustained recovery', async (t) => {
  const { view, tick, store, count, apply } = setup(t)
  await tick('unknown')
  await tick('unhealthy', 3)
  assert.equal(count(), 1)
  await tick('unhealthy')
  assert.equal(view().streak, 2)
  assert.equal(view().incident, undefined)
  await tick('unknown')
  assert.equal(store.count('ONE', 'incident'), 1)
  const id = view().incident!
  const item = () => store.get('ONE', 'incident', id)
  assert.equal(item().severity, 'critical')
  assert.equal(item().origin, 'monitor')
  assert.equal(item().environment, 'stage')
  assert.throws(
    () => apply({ type: 'incident.resolve', id, version: item().version, resolution: 'forced' }),
    /定时巡检/,
  )
  apply({ type: 'incident.acknowledge', id, version: item().version })
  await tick('unhealthy')
  await tick('healthy')
  assert.equal(item().status, 'acknowledged')
  await tick('unknown')
  await tick('healthy')
  await tick('healthy')
  assert.equal(item().status, 'resolved')
  assert.equal(item().resolvedBy?.id, 'system-monitor')
  assert.equal(item().acknowledgedBy?.id, 'operator')
  assert.equal(view().incident, undefined)
  for (let n = 0; n < 30; n++) await tick('healthy')
  assert.equal(view().samples.length, 24)
  assert.equal(store.count('ONE', 'probe'), 0)
  assert.equal(store.history('ONE').filter((r) => r.type === 'incident.firing').length, 1)
  assert.equal(store.history('ONE').filter((r) => r.type === 'incident.resolved').length, 1)
  apply({ type: 'incident.followUp', id, version: item().version })
  assert.ok(item().intake)
})
test('control changes invalidate in-flight results without invalidating a form on each background sample', async (t) => {
  const { store, config, project, advance, command, view, tick, apply, runs } = setup(t)
  const pause = { type: 'monitor.pause', ...command(), minutes: 15, reason: 'maintenance-staff' }
  await tick('unhealthy')
  await tick('unhealthy')
  advance()
  let complete!: () => void
  const waiting = new Promise<void>((r) => {
    complete = r
  })
  const scheduled = new Monitors(store, config, {
    scheduled: async () => {
      await waiting
      return { status: 'unhealthy', latencyMs: 420, summary: 'drop' }
    },
  })
  scheduled.tick()
  assert.throws(() => apply(pause, 'reviewer'), /权限/)
  const saved = apply(pause, 'operator', 'test-pause-1')
  assert.deepEqual(apply(pause, 'operator', 'test-pause-1'), saved)
  complete()
  await scheduled.drain()
  assert.equal(view().samples.length, 2)
  assert.equal(view().incident, undefined)
  assert.ok(view().until)
  assert.equal(view().streak, 0)
  assert.match(metrics(store, project, runs), /vibeone_resource_monitors\{state="paused"\} 1/)
  assert.doesNotMatch(metrics(store, project, runs), /probe-url|maintenance-staff/)
  assert.throws(() => apply(pause), /维护状态/)
  await tick('unhealthy', 899)
  assert.equal(view().streak, 0)
  await tick('unhealthy', 1)
  assert.equal(view().until, undefined)
  assert.equal(view().streak, 1)
  await tick('unhealthy', 120)
  assert.equal(view().streak, 1)
  await tick('unhealthy')
  await tick('unknown')
  const id = view().incident!
  apply({ ...pause, ...command() })
  assert.equal(view().incident, id)
  apply({ type: 'monitor.resume', ...command() })
  assert.equal(view().incident, id)
  assert.equal(view().streak, 0)
  advance(90)
  assert.equal(view().late, true)
  project.monitors![0]!.failures = 5
  assert.equal(view().incident, undefined)
  apply({ type: 'incident.resolve', id, version: 1, resolution: 'retired' })
  assert.equal(store.get('ONE', 'incident', id).status, 'resolved')
})
test('real loopback checks share the manual single-flight guard without creating release evidence', async (t) => {
  let start!: () => void, finish!: () => void
  const started = new Promise<void>((r) => {
      start = r
    }),
    canEnd = new Promise<void>((r) => {
      finish = r
    })
  let calls = 0
  const url = await loopback(t, async (_, res) => {
    calls++
    start()
    await canEnd
    res.writeHead(503).end('must not be copied')
  })
  const { store, config, project, view, ctx } = setup(t)
  const r = project.resources[0]!
  assert.equal(r.type, 'http')
  r.url = url
  const probes = new Probes()
  const scheduled = new Monitors(store, config, probes)
  scheduled.tick()
  await started
  await assert.rejects(probes.run(ctx(), config, r.id), /正在检查/)
  scheduled.tick()
  finish()
  await scheduled.drain()
  assert.equal(calls, 1)
  assert.equal(view().samples[0]?.status, 'unhealthy')
  assert.equal(store.count('ONE', 'probe'), 0)
  assert.doesNotMatch(JSON.stringify(view()), /must not be copied|127\.0\.0\.1/)
})
test('cold restart retains deadlines, while restoring a snapshot holds checks for human review', async (t) => {
  const { config, project, clock, advance, member } = setup(t)
  const root = mkdtempSync(join(tmpdir(), 'vo-monitor-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'start'),
    from = join(root, 'save'),
    to = join(root, 'recovered')
  const path = join(dir, 'delivery.sqlite')
  let calls = 0
  const http = {
    scheduled: async () => {
      calls++
      return { status: 'unknown' as const, summary: 'no data', latencyMs: 50 }
    },
  }
  const poll = async (store: Store) => {
    const m = new Monitors(store, config, http)
    m.tick()
    await m.drain()
  }
  let store = new Store(path, clock)
  await poll(store)
  store.close()
  store = new Store(path, clock)
  await poll(store)
  assert.equal(calls, 1)
  advance()
  await poll(store)
  assert.equal(calls, 2)
  await snapshot(dir, from)
  store.close()
  const result = await restore(from, to)
  assert.equal(result.held.monitors, 1)
  const next = new Store(join(to, 'delivery.sqlite'), clock)
  t.after(() => next.close())
  advance(1000)
  await poll(next)
  const data = monitorView(next, project, 'probe')!
  assert.equal(data.hold, true)
  assert.equal(calls, 2)
  executeCommand(
    { store: next, project, member: member('operator') },
    new Runs(next),
    'test-restore-1',
    { type: 'monitor.resume', id: 'probe', fingerprint: data.fingerprint, version: data.control },
  )
  await poll(next)
  assert.equal(calls, 3)
  assert.equal(monitorView(next, project, 'probe')!.streak, 1)
})

test('two projects can share local resource IDs while scheduling stays fair and bounded', async (t) => {
  const { config, store, project, advance } = setup(t)
  const create = (n: number) => Array.from({ length: n }, (_, i) => 'ready-' + i)
  const ids = create(14)
  project.resources = ids.map((id) => ({ ...project.resources[0]!, id }))
  project.monitors = ids.map((id) => ({ ...rule, id, failures: 1 }))
  const other = { ...project, id: 'TWO' }
  config.projects.push(other)
  let active = 0,
    total = 0,
    max = 0
  const scheduler = new Monitors(store, config, {
    scheduled: async (_, p) => {
      active++
      total++
      max = Math.max(max, active)
      await new Promise((resolve) => setImmediate(resolve))
      active--
      return { status: p === 'ONE' ? 'unhealthy' : 'healthy', latencyMs: 2, summary: 'local' }
    },
  })
  for (let i = 0; i < 5; i++) {
    scheduler.tick()
    scheduler.tick()
    await scheduler.drain()
  }
  assert.equal(max, 12)
  assert.equal(total, 28)
  assert.equal(store.count('ONE', 'incident'), 14)
  assert.equal(store.count('TWO', 'incident'), 0)
  assert.equal(monitorView(store, other, 'ready-3')?.samples[0]?.status, 'healthy')
  advance(900)
  scheduler.tick()
  await scheduler.drain()
  assert.equal(total, 40)
})
test('the background service starts a real read probe and waits for outstanding work on shutdown', async (t) => {
  const { createServer } = await import('../apps/server/server.ts')
  let calls = 0
  const url = await loopback(t, (_, reply) => {
    calls++
    reply.end('ok')
  })
  const { config, project, store, view } = setup(t)
  const resource = project.resources[0]!
  assert.equal(resource.type, 'http')
  resource.url = url
  const app = await createServer({
    store,
    config,
    background: true,
    origin: 'https://local.example.org',
  })
  await app.ready()
  await app.close()
  assert.equal(calls, 1)
  assert.equal(view().samples[0]?.status, 'healthy')
})

test('an automatic recovery wins over an open handoff editor and preserves the shift history', async (t) => {
  const { tick, view, apply, store } = setup(t)
  for (let i = 0; i < 3; i++) await tick('unhealthy')
  const id = view().incident!
  apply({ type: 'incident.acknowledge', id, version: 1 })
  apply({ type: 'incident.handover', to: 'admin', id, version: 2, note: 'check the next samples' })
  await tick('healthy')
  const before = store.get('ONE', 'incident', id)
  assert.equal(before.status, 'acknowledged')
  await tick('healthy')
  assert.throws(
    () =>
      apply({
        type: 'incident.handover',
        id,
        version: before.version,
        to: 'operator',
        note: 'back to me',
      }),
    { statusCode: 409 },
  )
  const after = store.get('ONE', 'incident', id)
  assert.equal(after.status, 'resolved')
  assert.equal(after.coordinator?.id, 'admin')
  assert.equal(store.get('ONE', 'incidentBook', id).updates.length, 1)
})
