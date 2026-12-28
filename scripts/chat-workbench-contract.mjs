// End-to-end against one Rust Host or two Go replicas. The parent harness
// also checks response shapes and guards every user read against secret leaks.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

export async function verifyWorkbench(h) {
  const { agent, command, control, page, poll, finish, send, origin, peer, viewer } = h
  const agentIds = [agent, 'steward']
  const id = await command({ type: 'session.create', title: '工作台验证', agentIds })
  const dispatch = { type: 'turn.dispatch', id, text: '请独立核对', agentIds }
  for (const ids of [
    [],
    [''],
    ['steward', 'steward'],
    [...agentIds, agent],
    Array.from({ length: 9 }, () => randomUUID()),
  ])
    await command({ ...dispatch, agentIds: ids }, { status: 400 })
  await command({ ...dispatch, agentIds: ['steward', randomUUID()] }, { status: 409 })
  await command({ ...dispatch, agentId: agent }, { status: 400 })
  await command(dispatch, { token: viewer, status: 403 })
  assert.equal((await page(id)).session.turnCount, 0)
  const key = randomUUID()
  const ids = await Promise.all(
    [origin, peer, origin, peer].map((at) => command(dispatch, { at, key })),
  )
  assert.equal(new Set(ids).size, 1)
  const queue = async (token) =>
    (await h.request('/v1/projects/VO/resources/queue/' + id, { at: peer, token })).items
  assert.deepEqual(
    (await queue()).map((x) => x.editable),
    [false, false],
  )
  await command(
    { type: 'turn.revise', id: ids[0], previous: dispatch.text, text: 'changed' },
    { status: 409 },
  )
  const history = await page(id)
  assert.equal(history.session.queued, 2)
  assert.deepEqual(
    history.turns.map((t) => t.agentId),
    agentIds,
  )
  assert.equal(history.turns[0].id, ids[0])
  for (const [i, t] of history.turns.entries()) {
    assert.deepEqual(t.dispatch, { id: ids[0], index: i + 1, total: 2, images: 0 })
    assert.equal(t.text, dispatch.text)
    assert.ok(!('actor' in t))
    const job = await poll(i ? peer : origin)
    assert.equal(job.id, t.id)
    assert.equal(job.context, undefined)
    await finish(job, { context: randomUUID() })
  }
  const turn = await send(id, '初始草稿')
  assert.deepEqual(
    (await queue()).map((x) => x.editable),
    [true],
  )
  assert.deepEqual(
    (await queue(viewer)).map((x) => x.editable),
    [false],
  )
  const revise = { type: 'turn.revise', id: turn, previous: '初始草稿', text: '修订正文' }
  await command(revise, { token: viewer, status: 403 })
  const editKey = randomUUID()
  assert.equal(await command(revise, { key: editKey }), turn)
  assert.equal(await command(revise, { key: editKey, at: peer }), turn)
  await command(revise, { at: peer, status: 409 })
  assert.equal((await queue())[0].text, '修订正文')
  const job = await poll()
  assert.equal(job.text, '修订正文')
  await command({ ...revise, previous: job.text }, { at: peer, status: 409 })
  await finish(job)
  assert.deepEqual(await queue(), [])
  await command({ ...dispatch, text: '不同' }, { at: peer, key, status: 409 })
  await control('pause', id, true)
  for (let i = 0; i < 9; i++) await command(dispatch)
  await send(id, '单人')
  await command(dispatch, { at: peer, status: 429 })
  const full = await page(id)
  assert.equal(full.session.queued, 19)
  assert.equal(full.session.turnCount, 22)
  assert.ok(!('dispatch' in full.turns.at(-1)))
  await command({ type: 'session.clear', id, turnCount: 22 })
  await control('archive', id, true)
  await command(dispatch, { at: peer, status: 409 })
  assert.equal(await poll(peer), null)
}
