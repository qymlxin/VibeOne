// An isolated local workload. No existing URL, credentials or database accepted.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, statSync, rmSync } from 'node:fs'
import { request, Agent } from 'node:http'
import { request as httpsRequest, Agent as HttpsAgent } from 'node:https'
import type { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { parseArgs } from 'node:util'
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'
import { demoConfig, seedDemo } from '../apps/server/demo.ts'
import { loadConfig } from '../apps/server/config.ts'
import { createServer } from '../apps/server/server.ts'
import { Store } from '../apps/server/store.ts'
import type { Requirement } from '../packages/contracts/model.ts'
import { origin as proxyOrigin, site, startProxy } from './host-proxy-lab.ts'
import { localLab } from './local-lab.ts'

const project = 'LOAD',
  origin = 'http://127.0.0.1'
const round = (v: number) => Math.round(v * 100) / 100
type Options = {
  size: number
  clients: number
  cycles: number
  start: 'direct' | 'pooled'
  gateway?: 'nginx' | 'traefik'
  budget?: number
  openingBudget?: number
  subsequentBudget?: number
}
interface Lab extends Options {
  root: string
  tokens: string[]
  key: string
}
function options(): Options {
  const option = { type: 'string' } as const
  const { values, tokens } = parseArgs({
    tokens: true,
    options: {
      size: option,
      clients: option,
      cycles: option,
      start: option,
      gateway: option,
      'p95-ms': option,
      'opening-p95-ms': option,
      'subsequent-p95-ms': option,
    },
  })
  if (tokens.length !== Object.keys(values).length) throw Error('Duplicate options')
  function number(value: string | undefined, initial: number, min: number, max: number) {
    if (value === undefined) return initial
    if (!/^[1-9][0-9]{0,5}$/.test(value) || Number(value) < min || Number(value) > max)
      throw Error('Expected a number from ' + min + ' to ' + max)
    return Number(value)
  }
  const clients = number(values.clients, 16, 1, 64),
    cycles = number(values.cycles, 4, 1, 32)
  if (clients * cycles > 240) throw Error('Use at most 240 client cycles per run')
  const start = values.start ?? 'direct'
  if (start !== 'direct' && start !== 'pooled') throw Error('Expected direct or pooled start')
  const gateway = values.gateway
  if (gateway !== undefined && gateway !== 'nginx' && gateway !== 'traefik')
    throw Error('Expected nginx or traefik gateway')
  const limit = (value?: string) => (value === undefined ? undefined : number(value, 0, 1, 60000))
  if (cycles === 1 && values['subsequent-p95-ms'] !== undefined)
    throw Error('Subsequent budget requires at least two cycles')
  return {
    start,
    gateway,
    size: number(values.size, 2500, 100, 25000),
    clients,
    cycles,
    budget: limit(values['p95-ms']),
    openingBudget: limit(values['opening-p95-ms']),
    subsequentBudget: limit(values['subsequent-p95-ms']),
  }
}
function seed(store: Store, { root, size, clients }: Lab) {
  const db = join(root, 'patterns.sqlite')
  seedDemo(db, demoConfig(origin))
  const patterns = new Store(db)
  let rows: Requirement[]
  try {
    rows = patterns.list('VO', 'requirement')
  } finally {
    patterns.close()
  }
  const done = rows.find((r) => r.stage === 'done')!
  const active = rows.filter(
    (r) => r.stage !== 'done' && r.stage !== 'observation' && r.stage !== 'release',
  )
  assert.ok(done && active.length)
  store.atomic(() => {
    for (let i = 0; i < size; i++) {
      const row =
        i % 10 < 6 ? done : active[(Math.floor(i / 10) * 4 + (i % 10) - 6) % active.length]!
      const owner = 'user' + (i % clients),
        id = project + '-' + (i + 1)
      const title = row.title + (i % 23 === 0 ? ' · scope ' : ' · stub ') + i
      store.insert(
        project,
        'requirement',
        {
          ...row,
          title,
          owner,
          tasks: row.tasks.map((task, n) => ({ ...task, owner: 'user' + ((i + n + 1) % clients) })),
        },
        id,
      )
      store.event(
        project,
        { id: owner, name: owner },
        { type: 'requirement.create', subject: id, requirement: id, note: title },
      )
    }
  })
}
async function service(settings: Lab) {
  const { clients, cycles, root, tokens, key } = settings
  const file = join(root, 'delivery.sqlite')
  const members = tokens.map((_, i) => ({ id: 'user' + i, name: 'Example ' + i, roles: ['admin'] }))
  const config = loadConfig(
    {
      users: members.map(({ id }, i) => ({ id, key: 'USER_' + i })),
      projects: [
        { id: project, name: 'Load', members, separateReviews: true, intakeKey: 'INTAKE' },
      ],
    },
    (name) => (name === 'INTAKE' ? key : tokens[Number(name.slice(5))]!),
  )
  const store = new Store(file)
  const lag = monitorEventLoopDelay({ resolution: 10 })
  const accepted: number[] = [],
    workspaceService: number[] = []
  try {
    seed(store, settings)
    const app = await createServer({
      config,
      store,
      origin: settings.gateway ? proxyOrigin : origin,
    })
    try {
      const port = Number(new URL(await app.listen({ host: '127.0.0.1', port: 0 })).port)
      parentPort!.postMessage(port)
      await once(parentPort!, 'message')
      // Install after warm-up. Node's request event follows connection handling
      // and header parsing. 'finish' is local and excludes client-side delivery.
      const epoch = performance.now()
      app.server.on('connection', () => {
        accepted.push(performance.now() - epoch)
      })
      app.server.prependListener('request', (req, res) => {
        if (req.url !== '/api/projects/' + project + '/workspace') return
        const started = performance.now()
        res.once('finish', () => workspaceService.push(performance.now() - started))
      })
      lag.enable()
      parentPort!.postMessage('ready')
      await once(parentPort!, 'message')
      lag.disable()
      parentPort!.postMessage('draining')
      await once(parentPort!, 'message')
    } finally {
      await app.close()
    }
  } finally {
    store.close()
  }
  const restart = new Store(file)
  try {
    const expected = 1 + clients * cycles
    const tickets = restart.count(project, 'intake')
    const comments = restart.count(project, 'comment')
    assert.equal(tickets, expected)
    assert.equal(comments, expected)
    assert.equal(restart.db.prepare('SELECT count(*) AS n FROM requests').get()!.n, expected)
    assert.equal(
      restart.db.prepare('SELECT count(*) AS n FROM audit').get()!.n,
      settings.size + expected * 2,
    )
    assert.equal(restart.db.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok')
    assert.equal(workspaceService.length, clients * cycles)
    parentPort!.postMessage({
      server: {
        connectionEvents: accepted.length,
        connectionSinceStartMs: accepted.length ? distribution(accepted) : null,
        workspaceRequestToFinishMs: distribution(workspaceService),
      },
      bytes: statSync(file).size,
      eventLoopP99Ms: round(lag.percentile(99) / 1e6),
      tickets,
      comments,
      integrity: 'ok',
    })
  } finally {
    restart.close()
  }
}
function distribution(times: number[]) {
  const ordered = times.toSorted((a, b) => a - b)
  const percentile = (n: number) => round(ordered[Math.ceil((n * ordered.length) / 100) - 1]!)
  return {
    count: times.length,
    p50: percentile(50),
    p95: percentile(95),
    p99: percentile(99),
    max: percentile(100),
  }
}
async function run(settings: Lab) {
  const { clients, cycles, tokens, key, size, budget } = settings
  const { gateway } = settings
  const agent = new (gateway ? HttpsAgent : Agent)({ keepAlive: true, maxSockets: clients })
  const send = gateway ? httpsRequest : request
  let lab: ReturnType<typeof localLab> | undefined
  const samples = new Map<string, number[]>()
  const opening: number[] = [],
    subsequent: number[] = []
  const pool = new Set<Socket>()
  const poolHits = new Set<Socket>()
  let preparationMs = 0
  const worker = new Worker(new URL(import.meta.url), { workerData: settings })
  const advance = async () => {
    const value = once(worker, 'message')
    worker.postMessage('next')
    return (await value)[0]
  }
  try {
    const [port] = await once(worker, 'message')
    lab = gateway ? localLab() : undefined
    const proxy = lab && gateway ? await startProxy(lab, gateway, port) : undefined
    const target = proxy ? proxy.tls : { port }
    async function client(index: number, cycle: number, preparePool = false) {
      const token = tokens[index]!,
        id = project + '-' + (1 + ((index + Math.max(0, cycle) * clients) % size))
      const api = '/api/projects/' + project
      const serial = 'case-' + index + '-step-' + cycle
      async function call<T = unknown>(
        name: string,
        path: string,
        body?: unknown,
        hook = false,
      ): Promise<T> {
        const start = performance.now()
        const data = body === undefined ? undefined : JSON.stringify(body)
        const value = await new Promise<T>((accept, reject) => {
          const req = send(
            {
              agent,
              host: '127.0.0.1',
              ...target,
              path,
              method: data ? 'POST' : 'GET',
              headers: {
                host: proxy ? site.hostname : '127.0.0.1',
                authorization: 'Bearer ' + (hook ? key : token),
                ...(data
                  ? {
                      'content-type': hook ? 'application/cloudevents+json' : 'application/json',
                      'content-length': Buffer.byteLength(data),
                      'idempotency-key': serial,
                    }
                  : {}),
              },
            },
            (res) => {
              res.setEncoding('utf8')
              let text = ''
              res.on('data', (chunk) => {
                text += chunk
              })
              res.once('error', reject)
              res.once('end', () => {
                if (res.statusCode !== 200)
                  return reject(Error(name + ' returned ' + res.statusCode))
                try {
                  accept(JSON.parse(text))
                } catch {
                  reject(Error('Invalid response from ' + name))
                }
              })
            },
          )
          if (preparePool) req.once('socket', (socket) => pool.add(socket))
          if (cycle === 0 && name === 'workspace')
            req.once('socket', (socket) => {
              if (pool.has(socket)) poolHits.add(socket)
            })
          req.on('error', reject)
          req.setTimeout(60000, () => req.destroy(Error('Client timeout')))
          req.end(data)
        })
        if (cycle >= 0) {
          const elapsed = performance.now() - start
          if (!samples.has(name)) samples.set(name, [])
          samples.get(name)!.push(elapsed)
          if (name === 'workspace') {
            if (cycle === 0) opening.push(elapsed)
            else subsequent.push(elapsed)
          }
        }
        return value
      }
      if (preparePool) {
        assert.deepEqual(await call('health', '/healthz'), { status: 'ok' })
        return
      }
      const ws = await call<{ member: { id: string } }>('workspace', api + '/workspace')
      assert.equal(ws.member.id, 'user' + index)
      for (const scope of ['active', 'mine', 'reviews', 'releases', 'search']) {
        const query = scope === 'search' ? 'q=scope' : 'scope=' + scope
        const result = await call<{ total: number; items: { id: string }[] }>(
          scope,
          api + '/queue?kind=requirement&limit=40&' + query,
        )
        assert.ok(
          result.items.length <= 40 &&
            result.items.every((item) => item.id.startsWith(project + '-')),
        )
        if (scope === 'search') assert.equal(result.total, Math.ceil(size / 23))
        if (scope === 'active')
          assert.equal(result.total, Math.floor(size / 10) * 4 + Math.max(0, (size % 10) - 6))
      }
      const backlog = await call<{ total: number; items: { id: string }[] }>(
        'backlog',
        api + '/iterations/backlog',
      )
      assert.equal(backlog.total, Math.floor(size / 10) * 4 + Math.max(0, (size % 10) - 6))
      assert.equal(backlog.items.length, 20)
      assert.ok(backlog.items.every((item) => item.id.startsWith(project + '-')))
      const detail = await call<{ item: { id: string } }>('detail', api + '/requirements/' + id)
      assert.equal(detail.item.id, id)
      const comment = { type: 'comment.add', id, text: 'Synthetic ' + serial }
      const saved = await call<{ id: string }>('write', api + '/commands', comment)
      assert.ok(saved.id)
      assert.deepEqual(await call('replay', api + '/commands', comment), saved)
      const event = {
        specversion: '1.0',
        source: 'urn:local:load',
        id: serial,
        type: 'io.vibeone.intake.requested',
        data: { author: 'Example', text: 'Synthetic item ' + serial },
      }
      const route = '/api/hooks/' + project + '/intake'
      const received = await call<{ id: string; duplicate: boolean }>('intake', route, event, true)
      assert.equal(received.duplicate, false)
      assert.deepEqual(await call('duplicate', route, event, true), {
        ...received,
        duplicate: true,
      })
    }
    await client(0, -1)
    if (settings.start === 'pooled') {
      const before = performance.now()
      await Promise.all(tokens.map((_, i) => client(i, -1, true)))
      preparationMs = performance.now() - before
      assert.equal(pool.size, clients, 'Could not prepare the requested connection pool')
    }
    await advance()
    const start = performance.now()
    await Promise.all(
      tokens.map(async (_, i) => {
        for (let n = 0; n < cycles; n++) await client(i, n)
      }),
    )
    const finished = performance.now()
    const seconds = (finished - start) / 1000
    assert.equal(await advance(), 'draining')
    // Release all upstream owners before closing the server. A proxy can still
    // hold connections that have not sent an HTTP request on this socket.
    agent.destroy()
    await lab?.close()
    lab = undefined
    const details = await advance()
    const shutdownAndVerificationMs = round(performance.now() - finished)
    const all = distribution([...samples.values()].flat())
    assert.equal(all.count, clients * cycles * 12)
    assert.equal(opening.length, clients)
    assert.equal(subsequent.length, clients * (cycles - 1))
    if (settings.start === 'pooled')
      assert.equal(poolHits.size, clients, 'Opening request did not reuse its prepared connection')
    const workspace = {
      start: settings.start,
      preparedConnections: pool.size,
      preparedConnectionsUsed: poolHits.size,
      preparationMs: round(preparationMs),
      openingMs: distribution(opening),
      subsequentMs: subsequent.length ? distribution(subsequent) : null,
      openingBudgetMs: settings.openingBudget,
      subsequentBudgetMs: settings.subsequentBudget,
    }
    console.info(
      JSON.stringify(
        {
          size,
          clients,
          cycles,
          seconds: round(seconds),
          shutdownAndVerificationMs,
          requestsPerSecond: round(all.count / seconds),
          milliseconds: all,
          workspace,
          gateway: gateway ?? null,
          operations: Object.fromEntries(
            [...samples].map(([name, times]) => [name, distribution(times)]),
          ),
          ...details,
          budget,
        },
        null,
        2,
      ),
    )
    const failures: string[] = []
    if (budget && all.p95 > budget) failures.push('overall')
    if (settings.openingBudget && workspace.openingMs.p95 > settings.openingBudget)
      failures.push('opening')
    if (
      settings.subsequentBudget &&
      workspace.subsequentMs &&
      workspace.subsequentMs.p95 > settings.subsequentBudget
    )
      failures.push('subsequent')
    if (failures.length) throw Error('Requested p95 threshold exceeded for ' + failures.join(', '))
  } finally {
    agent.destroy()
    try {
      await worker.terminate()
    } finally {
      await lab?.close()
    }
  }
}
async function main() {
  const opts = options()
  const root = mkdtempSync(join(tmpdir(), 'vo-load-'))
  const random = () => randomBytes(32).toString('hex')
  try {
    await run({
      ...opts,
      root,
      tokens: Array.from({ length: opts.clients }, random),
      key: random(),
    })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
if (isMainThread) await main()
else await service(workerData)
