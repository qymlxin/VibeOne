// An isolated local workload. No existing URL, credentials or database accepted.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, statSync, rmSync } from 'node:fs'
import { request, Agent } from 'node:http'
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

const project = 'LOAD',
  origin = 'http://127.0.0.1'
const round = (v: number) => Math.round(v * 100) / 100
type Options = { size: number; clients: number; cycles: number; budget?: number }
interface Lab extends Options {
  root: string
  tokens: string[]
  key: string
}
function options(): Options {
  const option = { type: 'string' } as const
  const { values, tokens } = parseArgs({
    tokens: true,
    options: { size: option, clients: option, cycles: option, 'p95-ms': option },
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
  return {
    size: number(values.size, 2500, 100, 25000),
    clients,
    cycles,
    budget: values['p95-ms'] !== undefined ? number(values['p95-ms'], 0, 1, 60000) : undefined,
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
  try {
    seed(store, settings)
    const app = await createServer({ config, store, origin })
    try {
      const port = Number(new URL(await app.listen({ host: '127.0.0.1', port: 0 })).port)
      parentPort!.postMessage(port)
      await once(parentPort!, 'message')
      lag.enable()
      parentPort!.postMessage('ready')
      await once(parentPort!, 'message')
      lag.disable()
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
    parentPort!.postMessage({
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
  const agent = new Agent({ keepAlive: true, maxSockets: clients })
  const samples = new Map<string, number[]>()
  const worker = new Worker(new URL(import.meta.url), { workerData: settings })
  const advance = async () => {
    const value = once(worker, 'message')
    worker.postMessage('next')
    return (await value)[0]
  }
  try {
    const [port] = await once(worker, 'message')
    async function client(index: number, cycle: number) {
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
          const req = request(
            {
              agent,
              host: '127.0.0.1',
              port,
              path,
              method: data ? 'POST' : 'GET',
              headers: {
                host: '127.0.0.1',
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
          req.on('error', reject)
          req.setTimeout(60000, () => req.destroy(Error('Client timeout')))
          req.end(data)
        })
        if (cycle >= 0) {
          if (!samples.has(name)) samples.set(name, [])
          samples.get(name)!.push(performance.now() - start)
        }
        return value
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
    await advance()
    const start = performance.now()
    await Promise.all(
      tokens.map(async (_, i) => {
        for (let n = 0; n < cycles; n++) await client(i, n)
      }),
    )
    const seconds = (performance.now() - start) / 1000
    const details = await advance()
    const all = distribution([...samples.values()].flat())
    console.info(
      JSON.stringify(
        {
          size,
          clients,
          cycles,
          seconds: round(seconds),
          requestsPerSecond: round(all.count / seconds),
          milliseconds: all,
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
    if (budget && all.p95 > budget) throw Error('Requested p95 threshold exceeded')
  } finally {
    agent.destroy()
    await worker.terminate()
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
