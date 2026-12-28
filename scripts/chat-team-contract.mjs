import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

// Atomic role creation and a single receipt across replicas, including
// conflicts introduced by an existing project member late in the batch.
export async function verifyTeam({ request, command, page, poll, origin, peer, viewer, control }) {
  const space = () => request('/v1/projects/VO/space', { at: peer })
  const initial = await space()
  const first = { name: ' 核验A ', role: ' 职责 1 ', engine: 'codex' }
  const last = { name: '核验B', role: '职责 2', engine: 'claude' }
  const create = { type: 'team.create', title: ' 试验团队 ', members: [first, last] }
  await command(create, { token: viewer, status: 403 })
  const malformed = [
    { title: 'x'.repeat(241) },
    { preset: 'x' },
    { members: [] },
    { members: [first] },
    { members: Array(9).fill(first) },
    ...[
      { name: '' },
      { role: ' ' },
      { name: '名'.repeat(22) },
      { role: '评'.repeat(683) },
      { role: 'q\u0000x' },
      { engine: 'custom' },
      { engine: null },
      { config: {} },
      { type: 'agent.create' },
    ].map((patch) => ({ members: [first, { ...last, ...patch }] })),
  ]
  for (const patch of malformed) await command({ ...create, ...patch }, { status: 400 })
  await command(JSON.stringify(create).replace('"name":', '"name":"dup","name":'), { status: 400 })
  for (const name of ['核验A', initial.agents[0].name]) {
    await command({ ...create, members: [first, { ...last, name }] }, { status: 409 })
  }
  const prior = await space()
  assert.deepEqual(prior.agents, initial.agents)
  assert.deepEqual(prior.sessions, initial.sessions)
  const key = randomUUID()
  const ids = await Promise.all(
    [origin, peer, peer, origin].map((at) => command(create, { key, at })),
  )
  assert.equal(new Set(ids).size, 1)
  await command({ ...create, title: 'other' }, { status: 409, key })
  await command(create, { status: 409, at: peer })
  const id = ids[0]
  const result = await space()
  assert.equal(result.agents.length, initial.agents.length + 2)
  assert.equal(result.sessions.length, initial.sessions.length + 1)
  const { session, turns } = await page(id)
  assert.deepEqual(turns, [])
  assert.equal(session.title, '试验团队')
  assert.equal(session.agentIds.length, 2)
  for (const [i, agentId] of session.agentIds.entries()) {
    const expected = create.members[i]
    const member = result.agents.find((a) => a.id === agentId)
    assert.equal(member.name, expected.name.trim())
    assert.equal(member.role, expected.role.trim())
    assert.equal(member.engine, expected.engine)
  }
  assert.equal(await poll(), null)
  await control('archive', id, true)
}
