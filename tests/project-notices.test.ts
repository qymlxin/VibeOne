import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { scenario, sampleBrief, testKey } from './fixtures.ts'
import { createServer } from '../apps/server/server.ts'
import { incidentCommand } from '../apps/server/incidents.ts'
import {
  acknowledge,
  notifications,
  notificationSummary,
  unreadByProject,
} from '../apps/server/notifications.ts'
import type { Permission } from '../packages/contracts/model.ts'
import { projectPageSize } from '../packages/contracts/project-notices.ts'

const host = 'notices.example.com',
  origin = 'https://' + host
const web = { host, origin, 'x-vibeone': 'web' }
const path = '/api/session/project-notices'
async function setup(t: TestContext) {
  let now = '2026-12-20T23:59:59.999Z'
  const s = scenario(t, { separateReviews: true }, () => now)
  const { config, store, project, ctx } = s
  const other = {
    ...project,
    id: 'TWO',
    members: [
      s.member('viewer'),
      s.member('operator'),
      { ...s.member('admin'), roles: ['viewer' as const] },
    ],
  }
  config.projects.push(other, { ...project, id: 'PRIVATE', members: [s.member('product')] })
  for (let i = 1; i <= 6; i++) config.projects.push({ ...project, id: 'TEST' + i })
  const app = await createServer({ config, store, origin })
  t.after(() => app.close())
  function report() {
    store.atomic(() =>
      incidentCommand(ctx('operator'), {
        type: 'incident.report',
        title: 'internal alarm',
        detail: 'private log',
        severity: 'critical',
      }),
    )
  }
  const login = async (as: Permission = 'admin') => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/session',
      headers: web,
      payload: { token: testKey('USER_' + as.toUpperCase()) },
    })
    assert.equal(r.statusCode, 200)
    return {
      ...web,
      cookie: String(r.headers['set-cookie']).split(';')[0]!,
      'x-vibeone-session': String(r.json().sessionRevision),
    }
  }
  const read = (headers: Record<string, string>, query = 'ids=ONE,TWO') =>
    app.inject({ url: path + '?' + query, headers })
  return {
    ...s,
    app,
    login,
    read,
    report,
    other,
    tomorrow() {
      now = '2026-12-21T00:00:00.000Z'
    },
  }
}

test('project notification counts require the matching browser, including after logout', async (t) => {
  const { app, login, read } = await setup(t)
  const session = await login()
  for (const headers of [
    web,
    { ...session, 'x-vibeone-session': 'stale' },
    { ...session, cookie: '' },
    { ...session, authorization: 'Bearer ' + testKey('USER_ADMIN') },
    { ...web, authorization: 'Bearer ' + testKey('RUNNER_KEY') },
  ])
    assert.equal((await read(headers)).statusCode, 401)
  assert.equal((await read({ ...session, origin: 'https://another.example.com' })).statusCode, 403)
  assert.equal((await read(session)).statusCode, 200)
  await app.inject({ method: 'DELETE', url: '/api/session', headers: session })
  assert.equal((await read(session)).statusCode, 401)
})
test('reject mixed membership, unexpected fields, duplicates and oversized selections before querying', async (t) => {
  const { login, read, other } = await setup(t)
  const session = await login()
  const batch = Array.from({ length: projectPageSize }, (_, i) => 'TEST' + (i + 1)).join(',')
  assert.equal((await read(session, 'ids=' + batch)).json().length, projectPageSize)
  for (const args of [
    '',
    'ids=',
    'ids=ONE,',
    'ids=ONE,&ids=ONE',
    'ids=ONE,TWO,ONE',
    'ids=ONE&member=admin',
    'ids=ONE&ids=TWO',
    'ids=one',
    'ids=ONE%20',
    'ids=ONE,' + batch,
  ])
    assert.equal((await read(session, args)).statusCode, 400, args)
  const absent = await read(session, 'ids=ONE,ZZ')
  assert.equal(absent.statusCode, 404)
  assert.deepEqual((await read(session, 'ids=ONE,PRIVATE')).body, absent.body)
  other.members = other.members.slice(0, 1)
  assert.deepEqual((await read(session)).body, absent.body)
})
test('aggregate only eligible notifications with the role in each project and return no customer text', async (t) => {
  const { login, read, store, advance, ctx, report, other } = await setup(t)
  report()
  advance('review')
  store.atomic(() =>
    incidentCommand(
      { ...ctx('operator'), project: other },
      {
        type: 'incident.report',
        title: 'second private incident',
        severity: 'critical',
        detail: 'never return this',
      },
    ),
  )
  const session = await login()
  const before = store.db.prepare('SELECT total_changes() n').get()
  const response = await read(session, 'ids=TWO,ONE')
  assert.equal(response.statusCode, 200)
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.deepEqual(response.json(), [
    { id: 'TWO', unread: 0, reviews: 0, incidents: 0, deadlines: 0 },
    { id: 'ONE', unread: 2, reviews: 1, incidents: 1, deadlines: 0 },
  ])
  assert.deepEqual(store.db.prepare('SELECT total_changes() n').get(), before)
  const viewer = await login('viewer')
  assert.equal((await read(viewer)).json()[0].unread, 0)
  const admin = ctx()
  const { through, today, stamp } = notifications(admin, {
    kind: 'all',
    state: 'unread',
    offset: 0,
  })
  acknowledge(admin, { type: 'notification.readAll', through, today, stamp })
  assert.equal((await read(session)).json()[0].unread, 0)
  const operator = await login('operator')
  assert.equal((await read(operator, 'ids=ONE')).json()[0].incidents, 1)
})
test('date rollover and independent review restrictions agree with each live project bell', async (t) => {
  const { change, advance, login, read, ctx, store, tomorrow, member } = await setup(t)
  change({ type: 'requirement.update', value: { ...sampleBrief, due: '2026-12-21' } }, 'product')
  member('developer').roles.push('reviewer')
  advance('review')
  const developer = ctx('developer')
  const query = async () => (await read(session, 'ids=ONE')).json()[0]
  const session = await login('developer')
  assert.equal((await query()).deadlines, 0)
  assert.equal((await query()).reviews, 0)
  tomorrow()
  assert.equal((await query()).deadlines, 1)
  for (const as of ['product', 'developer', 'operator', 'reviewer', 'admin', 'viewer'] as const) {
    const current = ctx(as)
    const tally = unreadByProject(current, store.now().slice(0, 10))
    assert.equal(tally.unread, notificationSummary(current).unread)
  }
  assert.equal((await query()).unread, notificationSummary(developer).unread)
})

test('counts span all pages and the browser rate cap is per user', async (t) => {
  const { login, read, report } = await setup(t)
  for (let i = 0; i < 24; i++) report()
  const session = await login()
  for (let n = 0; n < 90; n++) {
    const r = await read(session, 'ids=ONE')
    assert.equal(r.statusCode, 200)
    assert.equal(r.json()[0].incidents, 24)
  }
  assert.equal((await read(session, 'ids=ONE')).statusCode, 429)
  const second = await login('operator')
  assert.equal((await read(second, 'ids=ONE')).json()[0].incidents, 24)
})
