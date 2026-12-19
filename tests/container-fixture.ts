import { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomBytes } from 'node:crypto'
import { event, signedRequest, type Deployment } from '../packages/plugin-sdk/src/index.ts'
import { Journal } from '../apps/deployer/journal.ts'
import { resolveHost, type SingleProfile } from '../apps/deployer/runtime/profile.ts'
import { hostDelivery } from '../apps/deployer/runtime/engine.ts'
import { containerDriver } from '../apps/deployer/runtime/containers.ts'
import type { Invoke } from '../apps/deployer/runtime/platform.ts'
import { loopback } from './fixtures.ts'
import { secrets } from './deployer-fixture.ts'
import { hostJob, hostSpec, priorDigest } from './runtime-fixture.ts'

export const official = 'orders',
  standby = official + '-vo-previous',
  stage = official + '-vo-next'
export const signal = new AbortController().signal
const timestamp = '2026-05-01T00:00:00.123456789Z'
const zero = '0001-01-01T00:00:00Z'
export const id = () => randomBytes(32).toString('hex')
type Row = {
  id: string
  digest: string
  status: string
  owner: string
  mounts: string
  since: string
}
export async function machine(t: TestContext, kind: SingleProfile['kind'] = 'docker') {
  const root = mkdtempSync(join(tmpdir(), 'vo-gateways-containers-'))
  const db = join(root, 'journal.sqlite')
  const controls = {
    before: (_op: string) => {},
    after: (_op: string) => {},
    healthy: true,
    callback: true,
    available: true,
    ambiguous: false,
  }
  const slots = new Map<string, Row>()
  const url = await loopback(t, (_, res) => {
    res.writeHead(controls.healthy && slots.get(official)?.status === 'running' ? 200 : 503).end()
  })
  const { runtime, ...settings } = hostSpec
  const resolved = resolveHost({
    ...settings,
    package: runtime.package,
    profile: {
      kind,
      repository: 'registry.example/team/orders',
      containerPort: 8080,
      port: Number(new URL(url).port),
      name: official,
    },
  })
  const profile = resolved.profile as SingleProfile
  const spec = { ...resolved.spec, rolloutSeconds: 0 }
  const binding = spec.runtime.profile
  const original = {
    id: id(),
    status: 'running',
    owner: binding,
    since: timestamp,
    digest: priorDigest,
    mounts: '0',
  }
  slots.set(official, original)
  const writes: string[] = []
  const calls: string[][] = []
  const reports: { success: boolean; evidence: string }[] = []
  let journal = new Journal(db, spec)
  t.after(() => {
    journal.close()
    rmSync(root, { recursive: true, force: true })
  })
  const run: Invoke = async (program, args) => {
    assert.equal(program, kind)
    calls.push(args)
    const last = args.at(-1)!
    if (args[0] === 'port') return '127.0.0.1:' + profile.port
    if (args[0] === 'image') return JSON.stringify(controls.available ? [last] : [])
    assert.equal(args[0], 'container')
    if (args[1] === 'ls') {
      assert.equal(args[4], '--filter')
      const name = [official, standby, stage].find((n) => args[5] === 'name=^/?' + n + '$')
      assert.ok(name)
      return (slots.get(name)?.id ?? '') + (controls.ambiguous ? '\n' + id() : '')
    }
    const find = (ref: string) => {
      const pair = [...slots].find(([name, row]) => row.id === ref || name === ref)
      if (!pair) throw Error('missing container')
      return pair
    }
    if (args[1] === 'inspect') {
      const [name, row] = find(last)
      assert.ok(args[3]?.endsWith('{{.State.Status}}|{{json .State.StartedAt}}'))
      return [
        row.id,
        '/' + name,
        profile.repository + '@' + row.digest,
        row.status === 'running',
        row.owner,
        '',
        row.mounts,
        row.status,
        JSON.stringify(row.since),
      ].join('|')
    }
    const op = args[1] === 'rename' ? 'rename:' + last : args[1]!
    controls.before(op)
    writes.push(op)
    let result = ''
    if (op === 'create') {
      assert.equal(args[3], stage)
      assert.equal(slots.has(stage), false)
      result = id()
      slots.set(stage, {
        id: result,
        status: 'created',
        owner: binding,
        since: zero,
        digest: last.split('@')[1]!,
        mounts: '0',
      })
    } else {
      const ref = args[1] === 'rename' ? args[2]! : last
      const [name, row] = find(ref)
      assert.equal(ref, row.id)
      if (op === 'rm') slots.delete(name)
      else if (op === 'stop') row.status = 'exited'
      else if (op === 'start') {
        assert.equal(name, official)
        row.status = 'running'
        row.since = timestamp
      } else if (args[1] === 'rename') {
        assert.equal(slots.has(last), false)
        slots.delete(name)
        slots.set(last, row)
      } else throw Error('Unexpected write')
    }
    controls.after(op)
    return result
  }
  const driver = containerDriver(profile, binding, 0, run)
  const engine = () =>
    hostDelivery(spec, secrets, journal, driver, async (_url, options) => {
      assert.equal(
        new Headers(options?.headers).get('authorization'),
        'Bearer ' + secrets().receiptKey,
      )
      reports.push(JSON.parse(String(options?.body)))
      if (!controls.callback) throw Error('lost response')
      return Response.json({ id: 'ONE-1', version: 9 })
    })
  const job = { ...hostJob(), runtime: spec.runtime }
  function accept(order: Deployment = job) {
    const request = event(
      order.project,
      order.attempt,
      'release.' + order.action + '.requested',
      order.requirement,
      new Date().toISOString(),
      order,
    )
    const { body, headers } = signedRequest(request, secrets().signingKey)
    return engine().accept(Buffer.from(body), headers)
  }
  const restart = () => {
    journal.close()
    journal = new Journal(db, spec)
  }
  return {
    controls,
    job,
    accept,
    restart,
    profile,
    spec,
    driver,
    slots,
    original,
    writes,
    calls,
    run,
    reports,
    get journal() {
      return journal
    },
    recover: (verified = false, order: Deployment = job) =>
      engine().recover(order.attempt, signal, verified),
  }
}

export type Machine = Awaited<ReturnType<typeof machine>>
export async function interrupt(m: Machine, edge: number, order: Deployment = m.job) {
  const stop = () => {
    throw Error('simulated interruption')
  }
  m.controls.before = (op) => {
    if ((edge === 1 && op === 'stop') || (edge === 5 && op === 'start')) stop()
  }
  m.controls.after = (op) => {
    const boundary = ['create', '', 'stop', 'rename:' + standby, 'rename:' + official, '', 'start']
    if (boundary[edge] === op) stop()
  }
  const held = await m.accept(order).start!(signal)
  assert.equal(held.state, 'uncertain')
  m.controls.before = () => {}
  m.controls.after = () => {}
  m.restart()
  return held
}
