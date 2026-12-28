// Run immediately after verifyNode on the same disposable, drained lab.
// The node replies must remain null. No SDK or provider gets invoked.
import assert from 'node:assert/strict'

const project = '/v1/projects/VO/space'
const registration = '/v1/nodes/VO/poll'
const all = ['effort', 'jpeg']

export async function verifyNodeOptions({ origin, peer, node, admin, viewer }) {
  async function request(at, token, path, body, status = 200) {
    const response = await fetch(at + path, {
      headers: {
        Authorization: 'Bearer ' + token,
        Origin: at,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    })
    assert.equal(response.status, status, path)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const raw = await response.text()
    for (const secret of [admin, viewer, node])
      assert.ok(!raw.includes(secret), 'credential in response')
    return JSON.parse(raw)
  }
  async function check(at, expectedEngines, expectedInputs) {
    const space = await request(at, viewer, project)
    assert.deepEqual(space.engines, expectedEngines)
    assert.deepEqual(space.inputs, expectedInputs)
    assert.ok(['instance', 'seen', 'seenAt', 'runnerKey'].every((k) => !(k in space)))
  }
  const initial = await request(peer, admin, project)
  assert.ok(
    initial.sessions.every((s) => !s.active && !s.queued),
    'node lab must be drained',
  )
  assert.deepEqual(initial.inputs, all)
  const original = { instance: 'lab', engines: initial.engines, inputs: initial.inputs }
  const old = { instance: 'lab', engines: ['codex'] }
  const current = { instance: 'lab', engines: ['claude'] }
  await request(origin, node, project, undefined, 401)
  await request(origin, viewer, '/v1/projects/TEST/space', undefined, 403)
  const other = await request(origin, admin, '/v1/projects/TEST/space')
  assert.deepEqual(other.engines, [])
  assert.deepEqual(other.inputs, [])
  await request(peer, admin, registration, old, 401)
  await request(peer, node, '/v1/nodes/TEST/poll', old, 401)
  await request(peer, node, registration, { ...old, instance: 'different' }, 409)
  for (const inputs of [null, [], ['jpeg', 'jpeg'], ['undeclared']])
    await request(origin, node, registration, { ...old, inputs }, 400)
  await check(peer, original.engines, original.inputs)
  try {
    for (const [at, next, expected] of [
      [origin, old, []],
      [peer, { ...current, inputs: ['jpeg'] }, ['jpeg']],
      [origin, { ...old, inputs: ['jpeg', 'effort'] }, all],
      [peer, old, []],
      [origin, { ...current, inputs: ['effort'] }, ['effort']],
    ]) {
      assert.equal(await request(at, node, registration, next), null)
      await check(at === origin ? peer : origin, next.engines, expected)
    }
  } finally {
    assert.equal(await request(origin, node, registration, original), null)
  }
  await check(peer, original.engines, original.inputs)
}
