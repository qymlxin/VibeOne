// Exercise a fresh, disposable Host v1 over HTTP. The caller owns both
// processes and all secrets. Only this simulated execution node writes answers.
import assert from 'node:assert/strict'
import { verifyWorkbench } from './chat-workbench-contract.mjs'
import { randomUUID } from 'node:crypto'

const root = '/v1/projects/VO'
const commands = root + '/commands'
const nodes = '/v1/nodes/VO/'
const engines = ['codex', 'claude']
const errors = {
  400: 'invalid_input',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  413: 'too_large',
  429: 'queue_full',
}
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

export async function verifyContract({ origin, peer, admin, viewer, node, kind }) {
  assert.ok(kind === 'server' || kind === 'local')
  assert.ok([admin, viewer, node].every((k) => typeof k === 'string' && k.length >= 32))
  assert.equal(new Set([admin, viewer, node]).size, 3)
  const privateValues = new Set([admin, viewer, node])
  const handles = [randomUUID(), randomUUID()]
  for (const handle of handles) privateValues.add(handle)

  async function request(
    path,
    { at = origin, token = admin, body, key, status = 200, site = at } = {},
  ) {
    const headers = { Origin: site }
    if (token) headers.Authorization = 'Bearer ' + token
    if (key) headers['Idempotency-Key'] = key
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const response = await fetch(at + path, {
      headers,
      method: body === undefined ? 'GET' : 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    })
    assert.equal(response.status, status, path + ' returned HTTP ' + response.status)
    assert.equal(response.headers.get('access-control-allow-origin'), null)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const raw = await response.text()
    if (token !== node || status !== 200) {
      for (const value of privateValues)
        assert.ok(!raw.includes(value), 'private value exposed by ' + path)
      assert.ok(!/"(?:context|lease)"\s*:/.test(raw), 'private field exposed by ' + path)
    }
    let data
    try {
      data = JSON.parse(raw)
    } catch {
      assert.fail('invalid response at ' + path)
    }
    if (status !== 200) {
      assert.deepEqual(Object.keys(data).sort(), ['code', 'message'])
      assert.equal(data.code, errors[status])
      assert.ok(typeof data.message === 'string' && data.message.length)
    }
    return data
  }
  async function command(
    body,
    { at = origin, token = admin, key = randomUUID(), status = 200, path = commands } = {},
  ) {
    const result = await request(path, { at, token, key, body, status })
    if (status === 200) {
      assert.deepEqual(Object.keys(result), ['id'])
      assert.match(result.id, uuid)
      return result.id
    }
  }
  const space = (at = origin) => request(root + '/space', { at, token: viewer })
  const page = (id, query = '', at = peer) =>
    request(root + '/sessions/' + id + query, { at, token: viewer })
  const send = (id, text, agentId) => command({ type: 'turn.send', id, text, agentId })
  const control = (op, id, value, options) => command({ type: 'session.' + op, id, value }, options)
  const report = (path, job, details = {}, status = 200, at = peer) =>
    request(nodes + path, {
      at,
      token: node,
      body: { id: job.id, lease: job.lease, ...details },
      status,
    })
  const finish = (job, details = {}, status = 200) =>
    report('finish', job, { answer: 'Done', steps: [], status: 'succeeded', ...details }, status)
  const poll = async (at = origin, available = engines) => {
    const job = await request(nodes + 'poll', {
      at,
      token: node,
      body: { instance: 'lab', engines: available },
    })
    if (job !== null) {
      assert.ok(
        typeof job.lease === 'string' && /^[a-f0-9]{64}$/i.test(job.lease),
        'unexpected lease',
      )
      assert.ok(!privateValues.has(job.lease), 'lease reused')
      privateValues.add(job.lease)
    }
    return job
  }

  for (const at of new Set([origin, peer])) {
    assert.deepEqual(await request('/healthz', { at, token: '' }), { status: 'ok' })
    const me = await request('/v1/me', { at })
    assert.equal(me.host, kind)
    assert.equal(me.user.id, 'alice')
    assert.equal(me.user.name, '小林')
    assert.ok(me.projects.some((p) => p.id === 'VO' && p.role === 'admin'))
    assert.ok(me.projects.some((p) => p.id === 'TEST'))
    const reader = await request('/v1/me', { at, token: viewer })
    assert.deepEqual(
      reader.projects.map((p) => [p.id, p.role]),
      [['VO', 'viewer']],
    )
    await request('/v1/me', { at, token: '', status: 401 })
    await request('/v1/me', { at, token: node, status: 401 })
    await request('/v1/me', { at, site: 'https://cross-origin.invalid', status: 403 })
    await request('/v1/projects/TEST/space', { at, token: viewer, status: 403 })
    await request(nodes + 'poll', { at, body: { instance: 'lab', engines }, status: 401 })
    await request('/v1/nodes/TEST/poll', {
      at,
      token: node,
      body: { instance: 'lab', engines },
      status: 401,
    })
    const initial = await space(at)
    assert.deepEqual(initial.sessions, [])
    assert.deepEqual(initial.engines, [])
    assert.deepEqual(initial.agents, [
      { id: 'steward', name: '管家', role: '项目协调', engine: 'codex', fixed: true },
    ])
  }

  const createAgent = {
    type: 'agent.create',
    name: '合同验证助手',
    role: 'Review',
    engine: 'claude',
  }
  await request(commands, { body: createAgent, status: 400 })
  await command(createAgent, { token: viewer, status: 403 })
  await command(createAgent, { key: 'not-a-uuid', status: 400 })
  await command({ ...createAgent, engine: 'unknown' }, { status: 400 })
  await command({ ...createAgent, unknown: true }, { status: 400 })
  await command('{"type":"agent.remove","id":"steward","id":"steward"}', { status: 400 })
  await command({ type: 'agent.remove', id: 'steward' }, { status: 409 })
  await command({ type: 'agent.edit', id: 'steward', name: 'Rename', role: 'Ops' }, { status: 409 })
  const key = randomUUID()
  const agent = await command(createAgent, { key })
  assert.equal(await command(createAgent, { at: peer, key: key.toUpperCase() }), agent)
  await command(JSON.stringify(createAgent) + ' ', { key, status: 409 })
  await command(createAgent, { at: peer, status: 409 })
  const test = '/v1/projects/TEST/commands'
  const other = await command(createAgent, { at: peer, key, path: test })
  assert.notEqual(other, agent)
  await command({ type: 'agent.remove', id: other }, { path: test })
  const edit = { type: 'agent.edit', id: agent, name: '群组测试助手', role: 'Check' }
  assert.equal(await command(edit, { at: peer }), agent)
  const create = { type: 'session.create', title: '合约验证 · 协作', agentIds: [agent, 'steward'] }
  await command({ ...create, agentIds: [agent, agent] }, { status: 400 })
  const group = await command(create)
  await command({ type: 'agent.remove', id: agent }, { at: peer, status: 409 })
  await request('/v1/projects/TEST/sessions/' + group, { status: 404 })
  const personal = await command(
    { ...create, title: '合约验证 · 单人', agentIds: [agent] },
    { at: peer },
  )
  await command({ type: 'session.rename', id: personal, title: '合约验证 · 对话' })
  await control('pin', personal, true)
  const changed = (await page(personal)).session
  assert.ok(changed.pinned && changed.title === '合约验证 · 对话')
  await control('pin', personal, false)
  await command(
    { type: 'turn.send', id: personal, text: '越权', agentId: 'steward' },
    { status: 409 },
  )
  await command({ type: 'turn.send', id: group, text: '界'.repeat(10667) }, { status: 400 })
  await command({ type: 'turn.send', id: group, text: '被拒绝' }, { token: viewer, status: 403 })

  const submission = randomUUID()
  const first = { type: 'turn.send', id: group, text: '第一个任务' }
  const submitted = await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      command(first, { at: i % 2 ? peer : origin, key: submission }),
    ),
  )
  assert.equal(new Set(submitted).size, 1)
  const second = await send(group, '交给管家', 'steward')
  const solo = await send(personal, '单独对话')
  await control('archive', group, true, { status: 409 })
  await control('reset', group, undefined, { status: 409 })
  const waiting = await page(group)
  assert.equal(waiting.session.queued, 2)
  assert.deepEqual(
    waiting.turns.map((t) => t.status),
    ['queued', 'queued'],
  )
  assert.ok(waiting.turns.every((t) => t.author === '小林' && Number.isSafeInteger(t.createdAt)))
  assert.equal(await poll(peer, ['codex']), null, 'must not skip the first queued turn')
  const claims = (await Promise.all([poll(), poll(peer), poll(), poll(peer)])).filter(Boolean)
  assert.equal(claims.length, 1)
  const job = claims[0]
  assert.equal(job.id, submitted[0])
  assert.equal(job.sessionId, group)
  assert.equal(job.agentName, edit.name)
  assert.equal(job.role, edit.role)
  assert.equal(job.engine, 'claude')
  assert.equal(job.context, undefined)
  assert.deepEqual((await space(peer)).engines, engines)
  await command(edit, { status: 409 })
  await request(nodes + 'poll', {
    at: peer,
    token: node,
    body: { instance: 'other', engines },
    status: 409,
  })
  await report('heartbeat', job, { lease: '0'.repeat(64) }, 409)
  const progress = {
    answer: '部分内容',
    steps: [{ kind: 'plan', text: '先检查' }],
    context: handles[0],
  }
  assert.deepEqual(await report('heartbeat', job, progress), { cancel: false })
  await report('heartbeat', job, { context: handles[1] }, 409)
  await report('heartbeat', job, { steps: [{ kind: 'unfiltered', text: 'raw' }] }, 400)
  await report('heartbeat', job, { answer: '更新内容' }, 200, origin)
  const current = (await page(group)).turns[0]
  assert.equal(current.answer, '更新内容')
  assert.deepEqual(current.steps, progress.steps)
  assert.equal(current.status, 'running')
  const usage = { input: 12, output: 6 }
  assert.deepEqual(await finish(job, { usage }), { status: 'succeeded' })
  await finish(job, {}, 409)
  const lead = await poll(peer)
  assert.equal(lead.id, second)
  assert.equal(lead.engine, 'codex')
  assert.equal(lead.context, undefined)
  await finish(lead, { context: handles[1] })
  const single = await poll()
  assert.equal(single.id, solo)
  assert.equal(single.context, undefined)
  await finish(single)
  const resumed = await send(group, '续接')
  const continued = await poll(peer)
  assert.equal(continued.id, resumed)
  assert.ok(continued.context === handles[0], 'context missing after switching replicas')
  await finish(continued)
  await control('reset', group)
  const latest = await page(group, '?limit=2')
  assert.equal(latest.hasMore, true)
  assert.deepEqual(
    latest.turns.map((t) => t.seq),
    [2, 3],
  )
  const earlier = await page(group, '?limit=2&before=2', origin)
  assert.equal(earlier.hasMore, false)
  assert.deepEqual(
    earlier.turns.map((t) => t.seq),
    [1],
  )
  assert.deepEqual(earlier.turns[0].usage, usage)
  await request(root + '/sessions/' + group + '?limit=101', { status: 400 })

  const cancel = await send(group, '取消运行中的任务')
  const queued = await send(group, '取消等待中的任务')
  const running = await poll()
  assert.equal(running.id, cancel)
  assert.equal(running.context, undefined)
  await command({ type: 'turn.cancel', id: cancel }, { at: peer })
  assert.deepEqual(await report('heartbeat', running, {}, 200, origin), { cancel: true })
  assert.deepEqual(await finish(running), { status: 'cancelled' })
  assert.equal(await poll(peer), null)
  await command({ type: 'turn.cancel', id: queued })
  const cancelled = await page(group)
  assert.ok(cancelled.session.paused)
  assert.deepEqual(
    cancelled.turns.slice(-2).map((t) => t.status),
    ['cancelled', 'cancelled'],
  )
  await control('pause', group, false)
  await send(group, '模拟失败', 'steward')
  await send(group, '恢复后再执行')
  const failed = await poll()
  assert.equal(failed.context, undefined)
  await finish(failed, { status: 'failed', error: 'sdk_error', answer: '' })
  assert.equal(await poll(peer), null)
  assert.ok((await page(group)).session.paused)
  await control('pause', group, false, { at: peer })
  await finish(await poll())
  // A paused session still accepts messages up to its durable waiting limit.
  await control('pause', personal, true)
  const batch = await Promise.all(
    Array.from({ length: 20 }, (_, index) =>
      command(
        { type: 'turn.send', id: personal, text: '排队验证 ' + (index + 1) },
        { at: index % 2 ? origin : peer },
      ),
    ),
  )
  assert.equal(new Set(batch).size, 20)
  await command({ type: 'turn.send', id: personal, text: '超出队列容量' }, { status: 429 })
  assert.equal((await page(personal)).session.queued, 20)
  assert.ok((await poll(peer)) === null)
  await Promise.all(
    batch.map((id, index) =>
      command({ type: 'turn.cancel', id }, { at: index % 2 ? peer : origin }),
    ),
  )
  await control('pause', personal, false)
  for (const id of [group, personal]) {
    await control('archive', id, true)
    await command({ type: 'turn.send', id, text: '归档后禁止发送' }, { at: peer, status: 409 })
  }
  assert.equal(await poll(peer), null)
  for (const at of new Set([origin, peer])) {
    const result = await space(at)
    assert.equal(result.sessions.length, 2)
    assert.ok(result.sessions.every((s) => s.archived && !s.active && s.queued === 0))
  }
  await verifyWorkbench({
    origin,
    peer,
    admin,
    viewer,
    node,
    agent,
    command,
    send,
    request,
    control,
    poll,
    finish,
    report,
    page,
  })
}
