import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { event, signedRequest } from '../packages/plugin-sdk/src/index.ts'
import { Journal, Conflict, type Entry } from '../apps/deployer/journal.ts'
import { hash } from '../apps/deployer/runtime/bundles.ts'
import { composeOverride, containerDriver } from '../apps/deployer/runtime/containers.ts'
import { hostDelivery } from '../apps/deployer/runtime/engine.ts'
import { replaceFile } from '../apps/deployer/runtime/platform.ts'
import { loopback } from './fixtures.ts'
import { hostSpec, hostJob, nextDigest, priorDigest } from './runtime-fixture.ts'
import { secrets } from './deployer-fixture.ts'

const signal = new AbortController().signal
const spec = {
  ...hostSpec,
  rolloutSeconds: 0,
  runtime: { ...hostSpec.runtime, kind: 'compose' as const, scope: 'shop' },
}
const job = () => ({ ...hostJob(), runtime: spec.runtime })
const repository = 'registry.example/team/orders'
async function fixture(t: TestContext, afterSubmit = false) {
  const dir = await mkdtemp(join(tmpdir(), 'vo-compose-resume-'))
  const control = {
    healthy: true,
    created: false,
    owner: 'shop/orders',
    id: '4'.repeat(64),
    start: '2026-03-01T10:03:04.000000900Z',
    digest: priorDigest,
    staged: true,
    writes: 0,
    retry: false,
  }
  const url = await loopback(t, (_, res) => res.writeHead(control.healthy ? 200 : 503).end())
  const p = {
    name: 'orders',
    kind: 'compose',
    project: 'shop',
    probe: '/ready',
    port: Number(new URL(url).port),
    repository,
    file: join(dir, 'base'),
    checksum: hash('base'),
    override: join(dir, 'override'),
  } as const
  const old = composeOverride(p, priorDigest),
    next = composeOverride(p, nextDigest)
  await writeFile(p.file, 'base')
  await writeFile(p.override, old)
  const driver = containerDriver(p, hash('profile'), 1, async (program, args) => {
    assert.equal(program, 'docker')
    if (args[0] === 'image') return JSON.stringify(control.staged ? [args.at(-1)] : [])
    if (args[0] === 'container')
      return [
        control.id,
        'shop-orders-1',
        repository + '@' + control.digest,
        control.created ? 'false' : 'true',
        control.owner,
        'healthy',
        0,
        control.created ? 'created' : 'running',
        JSON.stringify(control.created ? '0001-01-01T00:00:00Z' : control.start),
      ].join('|')
    if (args.includes('ps')) return control.id
    control.writes++
    throw Error('transport ended after submission')
  })
  const file = join(dir, 'journal.sqlite')
  class Interrupt extends Journal {
    override composeCheckpoint(
      entry: Entry,
      phase: 'replacing' | 'submitting',
      fingerprint: string,
    ) {
      if (!afterSubmit && phase === 'submitting') throw Error('interrupted after override')
      return super.composeCheckpoint(entry, phase, fingerprint)
    }
  }
  let db: Journal = new Interrupt(file, spec)
  t.after(async () => {
    db.close()
    await rm(dir, { recursive: true, force: true })
  })
  const reports: string[] = []
  const service = () =>
    hostDelivery(spec, secrets, db, driver, async (_, init) => {
      reports.push(String(init?.body))
      return Response.json({ id: control.retry ? 'mismatch' : 'ONE-1', version: 2 })
    })
  const order = job()
  const { body, headers } = signedRequest(
    event(
      order.project,
      order.attempt,
      'release.deploy.requested',
      order.requirement,
      new Date().toISOString(),
      order,
    ),
    secrets().signingKey,
  )
  const entry = await service().accept(Buffer.from(body), headers).start!(signal)
  assert.equal(entry.state, 'uncertain')
  assert.equal(entry.host?.compose?.phase, afterSubmit ? 'submitting' : 'replacing')
  assert.equal(control.writes, afterSubmit ? 1 : 0)
  assert.equal(await readFile(p.override, 'utf8'), next)
  db.close()
  db = new Journal(file, spec)
  const recover = (verified = true) => service().recover(order.attempt, signal, verified)
  const restore = () => replaceFile(p.override, next, old)
  return { control, db, p, reports, order, recover, restore, next, old }
}
test('Compose recovery verifies the restored baseline across journal restart, never dispatches and retries a single failure receipt', async (t) => {
  const f = await fixture(t)
  assert.equal((await f.recover()).state, 'uncertain')
  await f.restore()
  assert.equal((await f.recover(false)).state, 'uncertain')
  assert.throws(() => f.db.reserve(job()), Conflict)
  f.control.retry = true
  const receipt = await f.recover()
  assert.equal(receipt.state, 'receipt')
  assert.equal(receipt.report?.success, false)
  assert.match(receipt.report?.evidence ?? '', /before submission/)
  assert.doesNotMatch(
    JSON.stringify(receipt.report),
    /shop-orders|registry\.example|vo-compose-resume/,
  )
  f.control.retry = false
  assert.equal((await f.recover(false)).state, 'settled')
  assert.equal(f.reports.length, 2)
  assert.equal(f.reports[0], f.reports[1])
  assert.equal(f.control.writes, 0)
  assert.equal(f.db.active(), undefined)
  assert.equal(f.db.reserve(job()).fresh, true)
})
test('restoring bytes does not forgive a restart, different service, candidate, missing image, base file replacement or failed probe', async (t) => {
  const f = await fixture(t)
  f.control.digest = nextDigest
  assert.equal((await f.recover()).state, 'uncertain')
  f.control.digest = priorDigest
  await f.restore()
  for (const change of [
    { id: '7'.repeat(64) },
    { start: '2026-03-01T10:03:04.000000901Z' },
    { owner: 'other/orders' },
    { staged: false },
    { healthy: false },
  ]) {
    const original = { ...f.control }
    Object.assign(f.control, change)
    assert.equal((await f.recover()).state, 'uncertain')
    Object.assign(f.control, original)
  }
  await replaceFile(f.p.file, 'base', 'base')
  assert.equal((await f.recover()).state, 'uncertain')
  assert.equal(f.control.writes, 0)
  assert.equal(f.reports.length, 0)
})
test('after compose up may have been submitted an override replacement remains ambiguous, even with human confirmation', async (t) => {
  const f = await fixture(t, true)
  await f.restore()
  assert.equal((await f.recover()).state, 'uncertain')
  await replaceFile(f.p.override, f.old, f.next)
  f.control.id = 'a'.repeat(64)
  f.control.digest = nextDigest
  assert.equal((await f.recover()).state, 'uncertain')
  assert.equal(f.control.writes, 1)
  assert.equal(f.reports.length, 0)
})
test('a lost response is accepted once when the submitted Compose override and healthy new image agree', async (t) => {
  const f = await fixture(t, true)
  f.control.id = 'a'.repeat(64)
  f.control.digest = nextDigest
  f.control.created = true
  assert.equal((await f.recover(false)).state, 'uncertain')
  f.control.created = false
  assert.equal((await f.recover(false)).report?.success, true)
  assert.equal((await f.recover()).state, 'settled')
  assert.equal(f.control.writes, 1)
  assert.equal(f.reports.length, 1)
})
test('Compose boundaries are ordered and stale writes cannot become dispatch rights', (t) => {
  const db = new Journal(':memory:', spec)
  t.after(() => db.close())
  const entry = db.move(db.reserve(job()).entry, {
    state: 'applying',
    host: { identity: hash('original'), previous: priorDigest, next: nextDigest },
  })
  assert.throws(() => db.composeCheckpoint(entry, 'submitting', hash('new')), Conflict)
  assert.throws(() => db.composeCheckpoint(entry, 'replacing', 'bad'), Conflict)
  const marked = db.composeCheckpoint(entry, 'replacing', hash('baseline'))
  assert.throws(() => db.composeCheckpoint(entry, 'replacing', hash('baseline')), Conflict)
  assert.throws(() => db.composeCheckpoint(marked, 'submitting', hash('baseline')), Conflict)
  const dispatched = db.composeCheckpoint(marked, 'submitting', hash('new'))
  assert.throws(() => db.composeCheckpoint(dispatched, 'submitting', hash('again')), Conflict)
})
