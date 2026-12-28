import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { fixture, testKey } from './fixtures.ts'
import { createServer } from '../apps/server/server.ts'

const base = '/api/projects/ONE',
  team = base + '/members',
  ws = base + '/workspace'
const host = 'team.example.com',
  origin = 'https://' + host
const web = { host, origin, 'x-vibeone': 'web' }
const as = (role: string) => ({ host, authorization: 'Bearer ' + testKey('USER_' + role) })
const admin = as('ADMIN')
const payload = () => ({ action: 'invite', name: '谢林', roles: ['viewer'], request: randomUUID() })
async function setup(t: TestContext, demo = false) {
  const { config, store, project } = fixture(t)
  config.projects.push({ ...project, id: 'TWO', members: [project.members[0]!] })
  const server = await createServer({ config, store, origin, demo })
  t.after(() => server.close())
  const get = (url: string, headers: Record<string, string>) => server.inject({ url, headers })
  const change = (data: Record<string, unknown>, headers = admin) =>
    server.inject({ method: 'POST', url: team, headers, payload: data })
  const redeem = (code: string) =>
    server.inject({
      method: 'POST',
      url: '/api/invitations/redeem',
      headers: web,
      payload: { code },
    })
  return { server, get, change, redeem }
}

test('project invitation has one winner, individual sessions, scoped access and immediate revocation', async (t) => {
  const { server, change, redeem, get } = await setup(t)
  const invite = await change(payload())
  assert.equal(invite.statusCode, 200, invite.body)
  assert.equal(invite.headers['cache-control'], 'no-store')
  const { id, code } = invite.json()
  assert.ok(code.startsWith('vo_invite_'))
  const both = await Promise.all([redeem(code), redeem(code)])
  assert.deepEqual(both.map((r) => r.statusCode).sort(), [200, 400])
  const { token } = both.find((r) => r.statusCode === 200)!.json()
  const key = { host, authorization: 'Bearer ' + token }
  const login = async () => {
    const response = await server.inject({
      method: 'POST',
      url: '/api/session',
      headers: web,
      payload: { token },
    })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(
      response.json().projects.map((p: { id: string }) => p.id),
      ['ONE'],
    )
    return {
      ...web,
      cookie: String(response.headers['set-cookie']).split(';')[0]!,
      'x-vibeone-session': response.json().sessionRevision,
    }
  }
  const a = await login(),
    b = await login()
  for (const h of [a, b, key]) {
    const body = await get(ws, h)
    assert.equal(body.statusCode, 200)
    assert.deepEqual(body.json().member.roles, ['viewer'])
    assert.equal((await get('/api/projects/TWO/workspace', h)).statusCode, 404)
    assert.equal((await get(team, h)).statusCode, 403)
  }
  const attempt = await change({
    action: 'roles',
    id,
    version: 2,
    roles: ['developer', 'operator'],
  })
  assert.equal(attempt.statusCode, 200, attempt.body)
  assert.equal((await change({ action: 'disable', id, version: 2 })).statusCode, 409)
  assert.equal((await get(ws, a)).statusCode, 401)
  assert.equal((await get(ws, b)).statusCode, 401)
  assert.deepEqual((await get(ws, key)).json().member.roles, ['developer', 'operator'])
  const c = await login()
  const rotated = await change({ action: 'reset', id, version: 3, roles: ['product'] })
  assert.equal(rotated.statusCode, 200)
  for (const h of [key, c]) assert.equal((await get(ws, h)).statusCode, 401)
  const after = (await redeem(rotated.json().code)).json().token
  const fresh = { host, authorization: 'Bearer ' + after }
  assert.equal((await get(ws, fresh)).statusCode, 200)
  assert.equal((await change({ action: 'disable', id, version: 5 })).statusCode, 200)
  assert.equal((await get(ws, fresh)).statusCode, 401)
  const roster = await get(team, admin)
  assert.equal(roster.json().items.find((m: { id: string }) => m.id === id).state, 'disabled')
  const records = await get(base + '/queue?kind=audit', admin)
  assert.equal(records.statusCode, 200)
  for (const res of [roster, records, await get(ws, admin)])
    for (const secret of [code, token, after, rotated.json().code])
      assert.ok(!res.body.includes(secret))
  assert.ok(records.body.includes('member.joined'))
})
test('only configured administrators invite, no demo enrollment, cross-origin exchange or unbounded retries', async (t) => {
  const demo = await setup(t, true)
  assert.equal((await demo.change(payload())).statusCode, 403)
  const { server, change, redeem, get } = await setup(t)
  assert.equal((await get('/api/session', { host })).json().login.invitation, true)
  assert.equal((await change(payload(), as('VIEWER'))).statusCode, 403)
  const code = (await change(payload())).json().code
  assert.equal(
    (
      await server.inject({
        url: '/api/invitations/redeem',
        method: 'POST',
        headers: { ...web, origin: 'https://other.example' },
        payload: { code },
      })
    ).statusCode,
    403,
  )
  for (let i = 0; i < 12; i++) assert.equal((await redeem('invalid')).statusCode, 400)
  assert.equal((await redeem('invalid')).statusCode, 429)
})
