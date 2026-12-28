import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

export async function verifyDecisions(h) {
  const { agent, viewer, command, send, report, page, control, poll, finish, peer } = h
  const inbox = (options = {}) =>
    h.request('/v1/projects/VO/resources/inbox/current', { at: peer, ...options })
  await inbox({ token: viewer, status: 403 })
  const id = await command({
    type: 'session.create',
    agentIds: [agent, 'steward'],
    title: '单次操作',
  })
  const turn = await send(id, '按需询问', agent)
  const job = await poll()
  const beat = (request, status) => report('heartbeat', job, { request }, status)
  const file = {
    id: randomUUID(),
    tool: 'Edit',
    path: 'src/proposed.ts',
    removed: 2,
    bytes: 3,
    all: false,
  }
  for (const invalid of [
    { tool: 'Bash' },
    { bytes: 1048577 },
    { all: 'false' },
    { id: 'x' },
    { content: 'private' },
    { path: '../out' },
    { path: 'src/\u202etext' },
    { path: 'src/.env.local' },
    { path: 'C:\\secrets' },
    { path: 'src//empty' },
    { tool: 'Write' },
  ])
    await beat({ ...file, ...invalid }, 400)
  const options = [
    { label: '第一项', description: '继续' },
    { label: '第二项', description: '不启用' },
  ]
  const q = { question: '使用哪种方式？', multiSelect: false, options }
  const second = { ...q, question: '哪些场景？', multiSelect: true }
  const form = { tool: 'AskUserQuestion', id: randomUUID(), questions: [q, second] }
  for (const questions of [
    [],
    [q, q],
    [{ ...q, options: [options[0], options[0]] }],
    [{ ...q, multiSelect: 1 }],
    [{ ...q, options: [...options, { label: 'A', description: '', preview: 'unsafe' }] }],
  ])
    await beat({ ...form, questions }, 400)
  const waiting = await beat(form)
  assert.deepEqual(waiting, { cancel: false })
  const ready = await inbox()
  assert.equal(ready.items.length, 1)
  assert.deepEqual(ready.items[0].request, form)
  assert.equal(ready.items[0].turnId, turn)
  assert.ok(
    ready.items[0].expiresAt - ready.now > 0 && ready.items[0].expiresAt - ready.now <= 180000,
  )
  await beat(form)
  assert.equal((await inbox()).items[0].expiresAt, ready.items[0].expiresAt)
  await beat({ ...form, questions: [q] }, 409)
  await beat(file, 409)
  assert.ok(!JSON.stringify(await page(id)).includes(q.question))
  const reply = { type: 'turn.respond', id: turn, requestId: form.id, allow: true }
  const ok = { choices: [0] },
    both = { choices: [0, 1] }
  for (const answers of [
    undefined,
    [],
    [ok],
    [both, ok],
    [ok, { choices: [2] }],
    [ok, { choices: [1, 1] }],
    [ok, { text: '' }],
    [ok, { text: 'A', choices: [1] }],
    [ok, { text: 'a'.repeat(1025) }],
  ])
    await command({ ...reply, answers }, { status: 400 })
  await command({ ...reply, allow: false, answers: [ok, ok] }, { status: 400 })
  const answers = [{ text: '手工确认' }, both]
  const yes = { ...reply, answers }
  await command(yes, { token: viewer, status: 403 })
  const key = randomUUID()
  assert.equal(await command(yes, { key }), turn)
  assert.equal(await command(yes, { at: peer, key }), turn)
  await command(yes, { at: peer, status: 409 })
  const delivered = await beat(form)
  assert.deepEqual(delivered, { cancel: false, decision: { id: form.id, allow: true, answers } })
  assert.equal((await beat(form)).decision.allow, false)
  assert.ok(!JSON.stringify(await inbox()).includes('手工确认'))
  await beat(file)
  await command({ ...reply, requestId: file.id, allow: false })
  assert.equal((await beat(file)).decision.allow, false)
  const another = { ...file, id: randomUUID() }
  await beat(another)
  await command({ type: 'turn.cancel', id: turn })
  await command({ ...reply, requestId: another.id }, { status: 409 })
  assert.deepEqual(await beat(another), { cancel: true })
  await finish(job)
  const closed = await inbox()
  assert.deepEqual(closed.items, [])
  for (const [request, state] of [
    [form, 'allowed'],
    [file, 'denied'],
    [another, 'cancelled'],
  ])
    assert.equal(closed.recent.find((r) => r.id === request.id)?.state, state)
  await control('pause', id, false)
  await send(id, '不同引擎', 'steward')
  const other = await poll()
  await report('heartbeat', other, { request: { ...file, id: randomUUID() } }, 409)
  await finish(other)
  await control('archive', id, true)
}
