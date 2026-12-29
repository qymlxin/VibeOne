import assert from 'node:assert/strict'
import test from 'node:test'
import { exportAudit, auditAnchor } from '../apps/server/audit-export.ts'
import { loadConfig } from '../apps/server/config.ts'
import { createServer } from '../apps/server/server.ts'
import type { Store } from '../apps/server/store.ts'
import { fixture, settings, testKey } from './fixtures.ts'

function append(store: Store, amount = 1) {
  store.atomic(() => {
    for (let i = 0; i < amount; i++) {
      for (const p of ['ONE', 'TWO']) {
        store.event(
          p,
          { id: 'owner', name: 'PrivateName' },
          {
            subject: p + '-42',
            type: 'requirement.create',
            requirement: p + '-42',
            note: 'Do not export this note https://lab.example',
          },
        )
      }
    }
  })
}
test('bounded audit collection freezes the upper event and stays in the correct project across gaps', (t) => {
  const { store } = fixture(t)
  const read = (q: object) => exportAudit(store, 'ONE', q)
  const empty = read({})
  assert.equal(empty.through, '0')
  assert.equal(empty.cursor, '0')
  append(store, 1003)
  assert.deepEqual(read({ through: '0' }).events, [])
  const first = read({ after: '0' })
  assert.equal(first.more, true)
  assert.equal(first.events.length, 500)
  assert.equal(first.cursor, auditAnchor(first.events.at(-1)))
  assert.equal(first.end, 2005)
  assert.equal(first.events[0]!.id, 'ONE-1')
  assert.equal(first.events[0]!.source, '/vibeone/projects/ONE')
  assert.doesNotMatch(JSON.stringify(first), /TWO|PrivateName|Do not export|lab\.example/)
  append(store)
  const second = read({ after: first.cursor, through: first.through })
  assert.equal(second.events[0]!.data.sequence, 1001)
  const third = read({ after: second.cursor, through: first.through })
  assert.equal(third.more, false)
  assert.equal(third.through, third.cursor)
  assert.equal(third.cursor, first.through)
  assert.deepEqual(
    third.events.map((r) => r.data.sequence),
    [2001, 2003, 2005],
  )
  assert.equal(read({ after: '2005' }).events.length, 1)
  assert.equal(read({ after: third.cursor }).events[0]!.id, 'ONE-2007')
  const recent = read({ tail: '1', limit: '4' })
  assert.deepEqual(
    recent.events.map((e) => e.data.sequence),
    [2001, 2003, 2005, 2007],
  )
  assert.equal(recent.prior, true)
  assert.equal(recent.more, false)
  assert.deepEqual(read({ after: recent.cursor }).events, [])
  assert.equal(store.history('ONE')[0]!.seq, 2007)
})
test('rejects other project positions, drift after restore, inverted ranges and ambiguous syntax', (t) => {
  const { store } = fixture(t)
  append(store, 4)
  const read = (q: object) => exportAudit(store, 'ONE', q)
  const { cursor, through } = read({ limit: '2' })
  for (const q of [
    { after: '2' },
    { through: exportAudit(store, 'TWO', {}).through },
    { after: through, through: cursor },
    { after: '1009' },
  ])
    assert.throws(() => read(q), /审计|起点/)
  for (const q of [
    { limit: '501' },
    { limit: '0' },
    { after: '001' },
    { after: '9999999999999999' },
    { tail: '1', after: '0' },
    { tail: '1', through },
    { note: true },
    { limit: ['1', '2'] },
    { through: '123' },
  ])
    assert.throws(() => read(q))
  store.db.exec("UPDATE audit SET type='run.failed' WHERE seq=3")
  assert.throws(() => read({ after: cursor }), /变化/)
  store.db.exec('DELETE FROM audit WHERE seq>4')
  assert.throws(() => read({ through }), /失效/)
})
test('administrators and read-only collectors have separate project-scoped access and no implicit fallback', async (t) => {
  const setup = settings()
  assert.throws(() =>
    loadConfig({ ...setup, projects: [{ ...setup.projects[0], auditKey: 'USER_ADMIN' }] }, testKey),
  )
  const { config, store } = fixture(t, { auditKey: 'AUDIT_KEY', metricsKey: 'METRICS_KEY' })
  append(store)
  const app = await createServer({ config, store, origin: 'https://one.example' })
  t.after(() => app.close())
  const get = (url: string, key: string) =>
    app.inject({ url, headers: { host: 'one.example', authorization: 'Bearer ' + testKey(key) } })
  const user = '/api/projects/ONE/audit-export',
    machine = '/api/audit/ONE'
  for (const key of ['USER_VIEWER', 'USER_OPERATOR', 'USER_REVIEWER'])
    assert.equal((await get(user, key)).statusCode, 403)
  for (const key of ['USER_ADMIN', 'AUDIT_OTHER', 'METRICS_KEY', 'INTAKE_KEY'])
    assert.equal((await get(machine, key)).statusCode, 401)
  for (const url of [user, '/api/metrics/ONE', '/api/projects/ONE/workspace'])
    assert.equal((await get(url, 'AUDIT_KEY')).statusCode, 401)
  const ok = await get(machine, 'AUDIT_KEY')
  assert.equal(ok.statusCode, 200)
  assert.equal(ok.headers['cache-control'], 'no-store')
  assert.equal((await get(user, 'USER_ADMIN')).json().cursor, ok.json().cursor)
  assert.equal((await get(machine + '?after=2', 'AUDIT_KEY')).statusCode, 409)
  assert.equal((await get(user + '?after=0&after=1', 'USER_ADMIN')).statusCode, 400)
  delete config.projects[0]!.auditKey
  assert.equal((await get(machine, 'AUDIT_KEY')).statusCode, 401)
})
