// Direct HTTP only. The process lab provisions and removes both databases.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { parseArgs } from 'node:util'

const project = '/v1/projects/TEST/'
const warmWaves = 5
const pageSize = 40
const round = (value) => Math.round(value * 100) / 100

function options(input) {
  const args = process.argv.slice(2)
  const { values, tokens } = parseArgs({
    args: args[0] === 'load' ? args.slice(1) : args,
    options: { size: { type: 'string' }, clients: { type: 'string' } },
    tokens: true,
  })
  if (tokens.length !== Object.keys(values).length) throw Error('Duplicate load option')
  function count(key, fallback, max) {
    const raw = String(input[key] ?? values[key] ?? fallback)
    if (!/^[1-9][0-9]*$/.test(raw) || Number(raw) > max)
      throw Error('Expected ' + key + ' from 1 to ' + max)
    return Number(raw)
  }
  return { size: count('size', 240, 100000), clients: count('clients', 48, 256) }
}
function summarize(samples) {
  const errorsByType = {}
  const valid = []
  for (const sample of samples) {
    if (sample.error) errorsByType[sample.error] = (errorsByType[sample.error] ?? 0) + 1
    else valid.push(sample.ms)
  }
  valid.sort((a, b) => a - b)
  const p = (q) => (valid.length ? round(valid[Math.ceil(valid.length * q) - 1]) : null)
  return {
    requests: samples.length,
    successes: valid.length,
    errors: samples.length - valid.length,
    errorsByType,
    p50Ms: p(0.5),
    p95Ms: p(0.95),
    p99Ms: p(0.99),
  }
}

export async function verifyLoad(input) {
  const { origin, peer, admin, kind, restart } = input
  const { size, clients } = options(input)
  const targets = [...new Set([origin, peer])]
  assert.equal(targets.length, kind === 'server' ? 2 : 1)
  for (const site of targets) {
    const url = new URL(site)
    assert.ok(url.origin === site && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
  }
  const auth = { Authorization: 'Bearer ' + admin }
  const get = async (site, path) =>
    fetch(site + path, {
      headers: path === '/healthz' ? {} : auth,
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    })
  async function command(site, body) {
    const response = await fetch(site + project + 'commands', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: { ...auth, 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
      body: JSON.stringify(body),
    })
    assert.equal(
      response.status,
      200,
      'Setup failed at ' + body.type + ' with HTTP ' + response.status,
    )
    const result = await response.json()
    assert.ok(typeof result.id === 'string' && result.id.length === 36)
    return result.id
  }

  const before = await (await get(origin, project + 'space')).json()
  assert.ok(
    before.sessions?.length === 0 && before.engines?.length === 0,
    'Use an empty lab project',
  )
  const started = performance.now()
  const count = Math.min(size, 64, Math.max(8, Math.ceil(size / 128)))
  const sessions = []
  for (let i = 0; i < count; i++) {
    const site = targets[i % targets.length]
    const title = '负载验证 ' + (i + 1)
    const id = await command(site, { type: 'session.create', agentIds: ['steward'], title })
    await command(site, { type: 'session.pause', id, value: true })
    sessions.push({ id, title, site, total: Math.floor(size / count) + (i < size % count ? 1 : 0) })
  }
  // At most one queued turn per paused session. Keep the number of writers
  // independent of measured reader concurrency.
  const writers = Math.min(sessions.length, 12)
  await Promise.all(
    Array.from({ length: writers }, async (_, worker) => {
      for (let i = worker; i < sessions.length; i += writers) {
        const { id, title, site, total } = sessions[i]
        for (let seq = 1; seq <= total; seq++) {
          const turn = await command(site, {
            type: 'turn.send',
            id,
            text: title + ' / ' + seq,
            agentId: 'steward',
          })
          await command(site, { type: 'turn.cancel', id: turn })
        }
        await command(site, { type: 'session.pause', id, value: false })
      }
    }),
  )
  const counts = new Map(sessions.map((s) => [s.id, s.total]))
  function validSpace(data) {
    return (
      data.sessions.length === count &&
      new Set(data.sessions.map((s) => s.id)).size === count &&
      data.sessions.every(
        (s) => s.turnCount === counts.get(s.id) && !s.active && !s.paused && s.queued === 0,
      )
    )
  }
  for (const site of targets)
    assert.ok(validSpace(await (await get(site, project + 'space')).json()), 'incomplete history')
  const seedMs = round(performance.now() - started)

  const scenarios = {
    latestPage: {
      route: (s) => project + 'sessions/' + s.id + '?limit=' + pageSize,
      valid: (data, s) => {
        const length = Math.min(pageSize, s.total)
        const hasMore = s.total > pageSize
        return (
          data.session.id === s.id &&
          data.session.turnCount === s.total &&
          data.hasMore === hasMore &&
          data.turns.length === length &&
          data.turns.every((turn, i) => {
            const seq = s.total - length + 1 + i
            return (
              turn.seq === seq && turn.status === 'cancelled' && turn.text === s.title + ' / ' + seq
            )
          })
        )
      },
    },
    space: { route: () => project + 'space', valid: validSpace },
    overview: {
      route: () => '/v1/me/activity/all/0',
      valid: (data) =>
        data.counts.active === 0 &&
        data.counts.waiting === 0 &&
        data.counts.recent === count &&
        data.items.length === Math.min(count, 24) &&
        new Set(data.items.map((s) => s.id)).size === data.items.length &&
        data.items.every(
          (s) =>
            s.project === 'TEST' &&
            counts.has(s.id) &&
            !s.active &&
            !s.paused &&
            s.queued === 0 &&
            Object.keys(s).length === 7,
        ),
    },
    healthz: { route: () => '/healthz', valid: (data) => data.status === 'ok' },
  }
  async function sample(scenario, client, wave) {
    const session = sessions[(wave * clients + client) % count]
    const site = targets[(client + wave) % targets.length]
    const path = scenario.route(session)
    const start = performance.now()
    let response
    try {
      response = await get(site, path)
      if (response.status !== 200) {
        await response.body?.cancel()
        return { error: 'HTTP_' + response.status }
      }
      const data = await response.json()
      const ms = performance.now() - start
      return scenario.valid(data, session) ? { ms } : { error: 'content' }
    } catch (error) {
      if (error.name === 'TimeoutError') return { error: 'timeout' }
      return { error: response ? 'content' : 'network' }
    }
  }
  const report = {}
  for (const [name, scenario] of Object.entries(scenarios)) {
    if (restart) await restart()
    const wave = (n) =>
      Promise.all(Array.from({ length: clients }, (_, client) => sample(scenario, client, n)))
    const first = summarize(await wave(0))
    const warmup = summarize(await wave(1))
    const samples = []
    for (let i = 0; i < warmWaves; i++) samples.push(...(await wave(i + 2)))
    report[name] = { first, warmup, warm: summarize(samples) }
  }
  return {
    kind,
    replicas: targets.length,
    size,
    clients,
    sessions: count,
    pageSize,
    seedMs,
    warmWaves,
    firstWave: restart ? 'after-process-readiness' : 'after-seed',
    report,
  }
}
