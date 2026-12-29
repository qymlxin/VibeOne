import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  directoryList,
  issued,
  dependencyResponse,
  workloadResponse,
} from '../scripts/member-responses.ts'
import { contracts } from '../scripts/contracts.ts'
import { createServer } from '../apps/server/server.ts'
import { memberAction } from '../packages/contracts/members.ts'
import { fixture, testKey } from './fixtures.ts'
import { dependencies } from './dependency-fixture.ts'
import { workloadFixture } from './workload-fixture.ts'

async function client(t: TestContext, { config, store }: ReturnType<typeof fixture>) {
  const host = 'team.example.org'
  const app = await createServer({ config, store, origin: 'https://' + host })
  t.after(() => app.close())
  return async (url: string, role = 'VIEWER', status = 200, payload?: object) => {
    const r = await app.inject({
      url: '/api/projects/ONE/' + url,
      method: payload ? 'POST' : 'GET',
      headers: { host, authorization: 'Bearer ' + testKey('USER_' + role) },
      payload,
    })
    assert.equal(r.statusCode, status)
    return r.json()
  }
}

test('the two paged operations document their discriminators as required exactly once', () => {
  const api = contracts('mock')['openapi.json']
  for (const [path, keys] of [
    ['iterations/{id}/workload', ['view', 'q', 'scope', 'owner', 'offset']],
    ['requirements/{id}/dependencies', ['view', 'q', 'offset']],
  ] as const) {
    const operation = api.paths['/api/projects/{project}/' + path]!.get as {
      parameters: { in: string; name: string; required: boolean; schema: { anyOf?: unknown[] } }[]
    }
    const query = operation.parameters.filter((p) => p.in === 'query')
    assert.deepEqual(query.map((p) => p.name).sort(), [...keys].sort())
    assert.deepEqual(
      query.filter((p) => p.required).map((p) => p.name),
      ['view'],
    )
    assert.equal(query.find((p) => p.name === 'view')!.schema.anyOf?.length, 2)
  }
  assert.doesNotMatch(JSON.stringify(api), /vo_invite_|vo_member_|\\\\p\{Cf\}/)
})

test('directory envelopes reflect fixed and invited identities with no invitation codes in reads', async (t) => {
  const call = await client(t, fixture(t))
  const request = { name: '演练人员', roles: ['operator'], action: 'invite', request: randomUUID() }
  await call('members', 'VIEWER', 403)
  await call('members', 'VIEWER', 403, request)
  const fixed = directoryList.parse(await call('members', 'ADMIN'))
  assert.equal(fixed.items[0]!.version, 0)
  const result = issued.parse(await call('members', 'ADMIN', 200, request))
  assert.ok('code' in result && result.code && result.expires)
  const response = directoryList.parse(await call('members', 'ADMIN'))
  const pending = response.items.find((m) => m.id === result.id)!
  assert.equal(pending.state, 'pending')
  assert.ok(!JSON.stringify(response).includes(result.code))
  await call('members', 'ADMIN', 409, request)
  const disabled = issued.parse(
    await call('members', 'ADMIN', 200, {
      action: 'disable',
      id: result.id,
      version: pending.version,
    }),
  )
  assert.deepEqual(disabled, { id: result.id })
  for (const name of ['A\u200bB', 'A\u0000B', 'A\nB', 'A\u202eB'])
    assert.equal(memberAction.safeParse({ ...request, name }).success, false)
})
test('candidate, archived peer, removed decision and empty history responses match the exported branches', async (t) => {
  const a = dependencies(t)
  const peer = a.create('Task prerequisite')
  const call = await client(t, a)
  const path = 'requirements/' + a.id + '/dependencies?view='
  await call(path + 'history&q=ignored', 'VIEWER', 400)
  await call(path + 'candidates', 'VIEWER', 403)
  const candidates = dependencyResponse.parse(
    await call(path + 'candidates&q=prerequisite', 'PRODUCT'),
  )
  assert.equal(candidates.items.length, 1)
  assert.equal(dependencyResponse.parse(await call(path + 'history')).total, 0)
  const edge = a.post(a.add(a.id, peer))
  a.post(a.remove(edge.id))
  a.withdraw(peer)
  const past = dependencyResponse.parse(await call(path + 'history'))
  assert.ok(past.items.every((i) => 'direction' in i && i.removed && i.peer.status === 'withdrawn'))
  assert.equal(past.items.length, 1)
})
test('staff, unsplit work, current tasks and archived rows match the selected response view', async (t) => {
  const a = workloadFixture(t)
  const call = await client(t, a)
  const path = 'iterations/' + a.plan.id + '/workload?view='
  await call(path + 'members&owner=developer', 'VIEWER', 400)
  await call(path + 'tasks&scope=unsplit&owner=developer', 'VIEWER', 400)
  const unsplit = workloadResponse.parse(await call(path + 'tasks&scope=unsplit'))
  assert.ok(unsplit.view === 'tasks' && unsplit.items[0] && !unsplit.items[0].task)
  a.advance('development')
  a.post(a.capacity('developer', 0))
  const people = workloadResponse.parse(await call(path + 'members'))
  assert.ok(people.view === 'members' && people.items[0]?.limit === 0)
  const rows = workloadResponse.parse(await call(path + 'tasks&owner=developer'))
  assert.ok(rows.view === 'tasks' && rows.items[0]?.task?.owner === 'developer')
  a.post(a.close())
  assert.deepEqual(workloadResponse.parse(await call(path + 'tasks&owner=developer')), rows)
})
