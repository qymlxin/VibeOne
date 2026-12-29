// End-to-end against one Rust Host or two Go replicas. The parent harness
// also checks response shapes and guards every user read against secret leaks.
import { verifyProjectRecords } from './chat-project-records.mjs'
import { verifyTeam } from './chat-team-contract.mjs'
import { verifyDecisions } from './chat-decisions-contract.mjs'
import assert from 'node:assert/strict'
import { imageFixture } from './chat-fixture.mjs'
import { randomUUID } from 'node:crypto'

export async function verifyWorkbench(h) {
  await verifyProjectRecords(h)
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
  const previous = [
    await send(id, '最早', agent),
    await send(id, '中间', 'steward'),
    await send(id, '最后', 'steward'),
  ]
  const turnIds = [previous[2], previous[0], previous[1]]
  const order = { type: 'session.order', id, previous, turnIds }
  await command({ ...order, turnIds: [previous[0], previous[0], previous[1]] }, { status: 400 })
  await command({ ...order, turnIds: [previous[0], previous[1], randomUUID()] }, { status: 400 })
  await command(order, { token: viewer, status: 403 })
  const orderKey = randomUUID()
  await command(order, { key: orderKey })
  await command(order, { key: orderKey, at: peer })
  await command(order, { status: 409, at: peer })
  const last = await send(id, '追加', 'steward')
  assert.deepEqual(
    (await queue()).map((t) => t.id),
    [...turnIds, last],
  )
  assert.deepEqual(
    (await page(id)).turns.slice(-4).map((t) => t.id),
    [...previous, last],
  )
  await control('pause', id, false)
  const head = await poll(peer, ['codex'])
  assert.equal(head.id, turnIds[0])
  await command({ ...order, previous: turnIds, turnIds: previous }, { status: 409 })
  await finish(head)
  assert.equal(await poll(peer, ['codex']), null)
  for (const turnId of [...turnIds.slice(1), last]) {
    const claimed = await poll()
    assert.equal(claimed.id, turnId)
    await finish(claimed)
  }
  for (const effort of ['ultra', '', false, 1, null]) {
    await command({ ...dispatch, effort }, { status: 400 })
  }
  const strict = await command({ ...dispatch, agentIds: ['steward'], effort: 'medium' })
  assert.equal((await page(id)).turns.at(-1).dispatch.effort, 'medium')
  assert.equal(await poll(), null)
  const capable = (inputs, status = 200) =>
    h.request('/v1/nodes/VO/poll', {
      at: peer,
      token: h.node,
      body: { instance: 'lab', engines: ['codex', 'claude'], inputs },
      status,
    })
  await capable(['effort', 'effort'], 400)
  await capable(['unknown'], 400)
  const advanced = await capable(['effort'])
  assert.equal(advanced.effort, 'medium')
  assert.equal(advanced.id, strict)
  await finish(advanced)
  const bytes = Buffer.from(imageFixture, 'base64')
  const oversized = Buffer.from(bytes)
  oversized.writeUInt16BE(1601, bytes.indexOf(Buffer.from([0xff, 0xc0])) + 7)
  const exif = Buffer.concat([
    bytes.subarray(0, 2),
    Buffer.from([0xff, 0xe1, 0, 2]),
    bytes.subarray(2),
  ])
  for (const images of [
    [],
    [imageFixture, imageFixture, imageFixture],
    ['abc'],
    ['bad!'],
    [imageFixture + '\n'],
    [bytes.subarray(0, -5).toString('base64')],
    [oversized.toString('base64')],
    [exif.toString('base64')],
    [Buffer.concat([bytes, bytes]).toString('base64')],
    [Buffer.alloc(512 * 1024 + 1).toString('base64')],
  ])
    await command({ ...dispatch, images }, { status: 400 })
  const images = [imageFixture, imageFixture]
  const pictured = await command({ ...dispatch, images, effort: 'high' })
  assert.equal(await capable(['effort']), null)
  assert.equal(await capable(['jpeg']), null)
  const details = await page(id)
  assert.ok(!JSON.stringify(details).includes(imageFixture))
  const children = details.turns.slice(-2)
  assert.equal(children[0].id, pictured)
  for (const t of children) {
    assert.equal(t.dispatch.images, 2)
    const path = '/v1/projects/VO/resources/images/' + t.id
    assert.deepEqual(await h.request(path, { token: viewer, at: peer }), { images })
    await h.request(path.replace('/VO/', '/TEST/'), { status: 404 })
    const withImages = await capable(['jpeg', 'effort'])
    assert.equal(withImages.id, t.id)
    assert.deepEqual(withImages.images, images)
    await finish(withImages)
  }
  await control('archive', id, true)
  await command(dispatch, { at: peer, status: 409 })
  assert.equal(await poll(peer), null)
  await verifyDecisions(h)
  await verifyTeam(h)
}
