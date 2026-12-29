import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

// The two replicas must agree on the project, revision and original receipt.
export async function verifyProjectRecords({ request, command, viewer, node, origin, peer }) {
  const collection = 'plan_1'
  const url = '/v1/projects/VO/resources/records/' + collection
  const other = url.replace('/VO/', '/TEST/')
  assert.deepEqual(await request(url), { items: [] })
  await request(url, { token: node, status: 401 })
  await request(other, { token: viewer, status: 403 })
  const id = randomUUID()
  const create = { type: 'record.save', collection, id, previous: '', value: '第一版\n☕' }
  await command(create, { token: viewer, status: 403 })
  for (const extra of [
    { previous: undefined },
    { previous: null },
    { previous: 0 },
    { value: ' ' },
    { collection: 'UPPER' },
    { id: 'not-a-uuid' },
    { project: 'TEST' },
  ])
    await command({ ...create, ...extra }, { status: 400 })
  await command({ ...create, value: '字'.repeat(8193) }, { status: 413 })

  const key = randomUUID()
  const pair = await Promise.all([origin, peer].map((at) => command(create, { at, key })))
  const previous = pair[0]
  assert.equal(previous, pair[1])
  await command(create, { status: 409 })
  await command({ ...create, value: 'different' }, { at: peer, key, status: 409 })
  const { items } = await request(url, { token: viewer, at: peer })
  assert.ok(Number.isSafeInteger(items[0]?.updatedAt) && items[0].updatedAt > 0)
  assert.deepEqual(items, [
    { id, revision: previous, value: create.value, updatedAt: items[0].updatedAt },
  ])
  assert.deepEqual(await request(other), { items: [] })
  assert.deepEqual(await request(url + '_other'), { items: [] })

  const update = { ...create, previous, value: '下一版' }
  const revision = await command(update, { at: peer })
  assert.notEqual(revision, previous)
  await command({ ...update, value: '过期' }, { status: 409 })
  assert.equal(await command(create, { key }), previous)
  const final = (await request(url)).items[0]
  assert.equal(final.revision, revision)
  assert.equal(final.value, update.value)
}
