import { acceptingProbe } from './release-fixture.ts'
import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { incidentCommand } from '../apps/server/incidents.ts'
import { readEvidence } from '../apps/server/evidence.ts'
import { createServer } from '../apps/server/server.ts'
import { detail } from '../apps/server/views.ts'
import { digest } from '../apps/server/config.ts'
import { checkpoint, scenario, type WithoutRef, loopback, testKey } from './fixtures.ts'
import { Pipelines, releaseCommand, confirm } from '../apps/server/releases.ts'
import type { Permission } from '../packages/contracts/model.ts'
import type { ReleaseCommand } from '../packages/contracts/commands.ts'
import { verifyRequest } from '../packages/plugin-sdk/src/events.ts'
import { holder } from '../apps/server/environments.ts'
import { Probes } from '../apps/server/probes.ts'

const plan = {
  type: 'release.plan' as const,
  environment: 'stage',
  artifact: 'orders:v2',
  fallback: 'orders:v1',
  strategy: 'deploy canary',
}
const approve = { type: 'release.decide' as const, outcome: 'approve' as const, reason: 'approved' }
const dispatch = { type: 'release.dispatch' as const }
const close = { type: 'release.close' as const, evidence: '指标符合要求' }

function setup(t: TestContext, url: string, production = false) {
  let now = Date.now()
  const target = {
    id: 'stage',
    name: 'stage',
    production,
    checks: ['probe'],
    ...(production
      ? { delivery: 'webhook', url, signingKey: 'SIGN', receiptKey: 'RECEIPT' }
      : { delivery: 'manual' }),
  }
  const app = scenario(
    t,
    {
      environments: [target],
      resources: [
        production
          ? acceptingProbe(url + '/ready')
          : {
              id: 'probe',
              name: 'health',
              owner: 'operator',
              type: 'http',
              url,
              environment: 'stage',
            },
      ],
    },
    () => new Date(now).toISOString(),
  )
  const { advance, store, read, ctx, id, config } = app
  const act = (c: WithoutRef<ReleaseCommand>, role: Permission = 'admin') =>
    store.atomic(() => releaseCommand(ctx(role), { ...c, id, version: read().version }))
  const latest = () => read().releases.at(-1)!
  const attempt = () => latest().attempts.at(-1)!
  advance('release')
  const probe = () => new Probes().run(ctx('operator'), config, 'probe')
  return {
    ...app,
    latest,
    attempt,
    act,
    probe,
    elapse: (ms: number) => {
      now += ms
    },
    pipelines: new Pipelines(config, store),
  }
}
test('manual non-production needs evidence, a recent post-release health result and resolved incidents', async (t) => {
  let good = true
  const url = await loopback(t, (_req, res) => res.writeHead(good ? 200 : 503).end())
  const { act, latest, read, attempt, store, probe, elapse, id, ctx } = setup(t, url)
  act(plan)
  assert.throws(() => act(dispatch), /尚未批准/)
  act(approve, 'reviewer')
  await probe()
  elapse(1000)
  act(dispatch, 'operator')
  assert.throws(() => act(dispatch), /重复/)
  assert.throws(() => act(close), /回执/)
  const receipt = {
    type: 'release.receipt' as const,
    attempt: attempt().id,
    success: true,
    evidence: 'pipeline #987',
  }
  assert.throws(() => act({ ...receipt, attempt: 'wrong' }), /过期/)
  act(receipt)
  assert.equal(latest().state, 'observing')
  assert.throws(() => act(close), /健康/)
  elapse(1000)
  good = false
  await probe()
  assert.throws(() => act(close), /健康/)
  good = true
  await probe()
  elapse(610_000)
  assert.throws(() => act(close), /健康/)
  await probe()
  const issue = store.atomic(() =>
    store.insert('ONE', 'incident', {
      origin: 'manual',
      severity: 'warning',
      status: 'open',
      title: 'error',
      detail: 'failure',
      requirement: id,
    }),
  )
  assert.throws(() => act(close), /事件/)
  store.atomic(() =>
    store.save('ONE', 'incident', { ...issue, status: 'resolved', resolution: 'fixed' }),
  )
  assert.throws(() => act(close), /恢复后/)
  elapse(1000)
  const proof = await probe()
  assert.equal(proof.requirement, id)
  assert.equal(proof.attempt, attempt().id)
  store.atomic(() =>
    store.insert('ONE', 'probe', {
      resource: proof.resource,
      summary: proof.summary,
      status: proof.status,
      checkedBy: proof.checkedBy,
      latencyMs: proof.latencyMs,
      resourceRevision: proof.resourceRevision,
      startedAt: proof.startedAt,
      requirement: id,
      attempt: randomUUID(),
    }),
  )
  assert.throws(() => act(close), /健康/)
  elapse(1000)
  const final = await probe()
  const resolved = store.get('ONE', 'incident', issue.id)
  elapse(1000)
  store.atomic(() =>
    incidentCommand(ctx('operator'), {
      type: 'incident.review',
      id: issue.id,
      version: resolved.version,
      impact: 'delay',
      causeStatus: 'confirmed',
      cause: 'overloaded',
      recovery: 'checked',
      actions: [{ title: 'Follow-up', owner: 'developer', due: '2099-12-31' }],
    }),
  )
  assert.equal(store.get('ONE', 'incident', issue.id).resolvedAt, resolved.updatedAt)
  act(close)
  const frozen = readEvidence(ctx('viewer'), id)
  assert.equal(frozen.snapshot.recoveries[0]?.id, issue.id)
  assert.equal(frozen.snapshot.observations[0]?.id, final.id)
  assert.equal(frozen.snapshot.releases[0]?.attempts[0]?.evidenceSha256, digest(receipt.evidence))
  assert.deepEqual(latest().observations, [{ ...final, resourceName: 'health' }])
  good = false
  elapse(6000)
  const other = await probe()
  assert.equal(other.attempt, undefined)
  assert.equal(other.status, 'unhealthy')
  assert.equal(latest().observations![0]?.status, 'healthy')
  assert.deepEqual(readEvidence(ctx('viewer'), id), frozen)
  assert.equal(read().stage, 'done')
  assert.throws(() => act(close), /验收/)
})
test('production requires separate approver, sends once, correlates receipts and protects rollback', async (t) => {
  const requests: Array<{ id: string; data: { artifact: string } }> = []
  const url = await loopback(t, async (req, res) => {
    const data = []
    for await (const part of req) data.push(part)
    const bytes = Buffer.concat(data)
    if (
      !verifyRequest(
        bytes,
        String(req.headers['x-vibeone-timestamp']),
        String(req.headers['x-vibeone-signature']),
        testKey('SIGN'),
      )
    ) {
      res.writeHead(401).end()
      return
    }
    requests.push(JSON.parse(bytes.toString()))
    res.writeHead(202).end()
  })
  const { act, pipelines, attempt, latest, project, id, store, read } = setup(t, url, true)
  act(plan)
  assert.throws(() => act(approve), /申请人/)
  act(approve, 'reviewer')
  act(dispatch)
  await Promise.all([pipelines.drain(), pipelines.drain()])
  assert.equal(requests.length, 1)
  assert.equal(attempt().state, 'waiting')
  assert.equal(read().stage, 'release')
  const body = {
    requirement: id,
    attempt: attempt().id,
    artifact: 'orders:v2',
    success: true,
    evidence: 'OK',
  }
  assert.equal(requests[0]!.id, body.attempt)
  assert.throws(() => act({ ...body, type: 'release.receipt' }), /鉴权/)
  const receipt = (changes: Partial<typeof body> = {}) =>
    confirm(store, project, 'stage', { ...body, ...changes })
  assert.throws(() => receipt({ attempt: randomUUID() }), /不匹配/)
  assert.throws(() => receipt({ artifact: 'wrong' }), /制品/)
  receipt()
  assert.deepEqual(receipt(), { id, duplicate: true })
  assert.throws(() => receipt({ success: false }), /冲突/)
  assert.equal(read().stage, 'observation')
  act({ type: 'release.rollback', reason: '新版本异常' })
  assert.throws(() => act(dispatch), /批准/)
  assert.throws(() => act(approve), /申请人/)
  act(approve, 'reviewer')
  act(dispatch)
  await pipelines.drain()
  assert.equal(requests[1]?.data.artifact, plan.fallback)
  receipt({ attempt: attempt().id, artifact: plan.fallback })
  assert.equal(latest().state, 'rolledBack')
  assert.equal(read().stage, 'development')
  assert.ok(read().tasks.every((task) => task.status === 'todo'))
})
test('an ambiguous pipeline is reconciled without retry, and changed target cannot inherit approval', async (t) => {
  let calls = 0
  const url = await loopback(t, (_req, res) => {
    calls++
    res.writeHead(502).end()
  })
  const { act, pipelines, attempt, project, latest, id, store } = setup(t, url, true)
  act(plan)
  act(approve, 'reviewer')
  project.environments[0]!.name = 'changed'
  assert.throws(() => act(dispatch), /变更/)
  project.environments[0]!.name = 'stage'
  act(dispatch)
  await pipelines.drain()
  await pipelines.drain()
  assert.equal(calls, 1)
  assert.equal(attempt().state, 'uncertain')
  confirm(store, project, 'stage', {
    attempt: attempt().id,
    requirement: id,
    artifact: plan.artifact,
    success: false,
    evidence: 'not deployed',
  })
  assert.equal(latest().state, 'failed')
  act(plan)
  assert.equal(latest().state, 'requested')
})

test('a fast callback cannot be overwritten by the transport acknowledgment', async (t) => {
  let handle: (attempt: string) => void = () => {}
  const url = await loopback(t, async (req, res) => {
    const data = []
    for await (const part of req) data.push(part)
    handle(JSON.parse(Buffer.concat(data).toString()).id)
    res.writeHead(202).end()
  })
  const { act, pipelines, attempt, project, id, store, read } = setup(t, url, true)
  handle = (attempt) => {
    confirm(store, project, 'stage', {
      attempt,
      requirement: id,
      artifact: plan.artifact,
      success: true,
      evidence: 'early',
    })
  }
  act(plan)
  act(approve, 'reviewer')
  act(dispatch)
  await pipelines.drain()
  assert.equal(read().stage, 'observation')
  assert.equal(attempt().state, 'succeeded')
})

test('environment ownership serializes approved plans through observation, recovery or explicit withdrawal', async (t) => {
  const url = await loopback(t, (_req, res) => res.writeHead(200).end())
  const { store, act, ctx, read, id, attempt, elapse, probe } = setup(t, url)
  const other = store.atomic(() => store.insert('ONE', 'requirement', read(), 'ONE-2'))
  const second = (c: WithoutRef<ReleaseCommand>) =>
    store.atomic(() =>
      releaseCommand(ctx(), {
        ...c,
        id: other.id,
        version: store.get('ONE', 'requirement', other.id).version,
      }),
    )
  const owner = () => holder(store, 'ONE', 'stage')?.requirement
  act(plan)
  second(plan)
  assert.equal(owner(), undefined)
  act(approve)
  assert.equal(owner(), id)
  assert.equal(holder(store, 'TWO', 'stage'), undefined)
  assert.equal(holder(store, 'ONE', 'other'), undefined)
  assert.throws(() => second(approve), /占用/)
  act(dispatch)
  assert.throws(() => second(approve), /占用/)
  act({ type: 'release.receipt', attempt: attempt().id, success: true, evidence: 'OK' })
  assert.throws(() => second(approve), /占用/)
  elapse(50)
  await probe()
  act(close)
  assert.equal(owner(), undefined)
  second(approve)
  assert.equal(owner(), other.id)
  second({ type: 'release.rework', reason: 'correct target' })
  assert.equal(owner(), undefined)
})

test('delivery stores only allowlisted facts, all runs, past attempts and applied recovery milestones', async (t) => {
  const url = await loopback(t, (_req, res) => res.writeHead(200).end())
  const { act, attempt, ctx, store, config, read, probe, elapse, id } = setup(t, url)
  const privateNote = 'DO-NOT-EXPORT'
  const service = await createServer({ store, config, origin: 'https://example.test' })
  t.after(() => service.close())
  const route = (project = 'ONE') =>
    '/api/projects/' + project + '/requirements/' + id + '/evidence'
  const request = (secret = 'USER_VIEWER', project = 'ONE') =>
    service.inject({
      method: 'GET',
      url: route(project),
      headers: { host: 'example.test', authorization: 'Bearer ' + testKey(secret) },
    })
  assert.equal((await request()).statusCode, 404)
  assert.equal(detail(ctx(), id).hasEvidence, false)
  act(plan)
  act({ ...approve, outcome: 'return' })
  act(plan)
  act(approve)
  act(dispatch)
  act({ type: 'release.receipt', attempt: attempt().id, success: false, evidence: privateNote })
  elapse(2000)
  act(plan)
  act(approve)
  act(dispatch)
  act({ type: 'release.receipt', attempt: attempt().id, success: true, evidence: privateNote })
  elapse(1000)
  store.atomic(() => {
    for (let i = 0; i < 102; i++)
      store.insert('ONE', 'run', {
        requirement: id,
        revision: 1,
        role: 'developer',
        engine: 'codex',
        status: 'succeeded',
        instruction: privateNote,
        requester: { id: 'admin', name: privateNote },
        steps: [],
        result: { summary: privateNote, diff: privateNote, checkpoint },
      })
    store.insert('ONE', 'intake', {
      source: 'manual',
      externalId: privateNote,
      author: privateNote,
      origin: privateNote,
      text: privateNote,
      state: 'linked',
      requirement: id,
    })
    for (const scope of ['environment', 'unrelated', 'otherTenant', 'earlier'])
      store.insert(
        scope === 'otherTenant' ? 'TWO' : 'ONE',
        'incident',
        {
          severity: 'critical',
          origin: 'manual',
          status: 'resolved',
          title: privateNote,
          detail: privateNote,
          environment: scope === 'unrelated' ? 'elsewhere' : 'stage',
          resolvedAt: scope === 'earlier' ? new Date(0).toISOString() : store.now(),
        },
        scope,
      )
  })
  elapse(1000)
  await probe()
  act({ ...close, evidence: privateNote }, 'operator')
  assert.equal((await request('RUNNER_KEY')).statusCode, 401)
  assert.equal((await request('USER_VIEWER', 'OTHER')).statusCode, 404)
  const response = await request()
  assert.equal(response.statusCode, 200)
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.ok(!response.body.includes(privateNote))
  assert.ok(!response.body.includes('orders:v'))
  assert.ok(!response.body.includes('PR #55'))
  assert.ok(!response.body.includes(read().title))
  const { snapshot, sha256 } = readEvidence(ctx('viewer'), id)
  assert.deepEqual(response.json(), { snapshot, sha256 })
  assert.equal(digest(JSON.stringify(snapshot)), sha256)
  assert.equal(detail(ctx(), id).hasEvidence, true)
  assert.equal(snapshot.runs.length, 102)
  assert.deepEqual(snapshot.runs.at(-1)?.checkpoint, checkpoint)
  assert.equal(snapshot.closure.evidenceSha256, digest(privateNote))
  assert.equal(snapshot.tasks[0]?.completedBy, 'developer')
  assert.equal(snapshot.designs[0]?.plan?.[0]?.owner, 'developer')
  assert.deepEqual(
    snapshot.releases.map((r) => r.state),
    ['rejected', 'failed', 'closed'],
  )
  assert.deepEqual(
    snapshot.recoveries.map((r) => r.id),
    ['environment'],
  )
  assert.equal(snapshot.requirement.version, read().version)
  store.db
    .prepare(
      "UPDATE records SET body=json_set(body,'$.snapshot.closure.operator','changed') WHERE project=? AND kind='evidence' AND id=?",
    )
    .run('ONE', id)
  const altered = await request()
  assert.equal(altered.statusCode, 409)
  assert.equal(altered.json().code, 'invalid_evidence')
  assert.ok(!altered.body.includes('changed'))
  // Simulate a delivery that predates the feature. Never infer its snapshot from today's dashboard.
  store.db.prepare("DELETE FROM records WHERE kind='evidence'").run()
  assert.equal(detail(ctx(), id).hasEvidence, false)
  assert.equal((await request()).statusCode, 404)
})

test('closing, audit and evidence share one transaction and a retry cannot replace a snapshot', async (t) => {
  const url = await loopback(t, (_req, res) => res.writeHead(200).end())
  const { act, attempt, ctx, store, config, read, probe, elapse, id } = setup(t, url)
  act(plan)
  act(approve)
  act(dispatch)
  act({ type: 'release.receipt', attempt: attempt().id, success: true, evidence: 'deployed' })
  elapse(1000)
  await probe()
  const version = read().version
  const before = store.history('ONE').length
  store.db.exec(
    "CREATE TEMP TRIGGER unavailable BEFORE INSERT ON records WHEN NEW.kind='evidence' BEGIN SELECT RAISE(ABORT,'write failed'); END",
  )
  assert.throws(() => act(close), /write failed/)
  assert.equal(read().stage, 'observation')
  assert.equal(read().version, version)
  assert.equal(store.history('ONE').length, before)
  store.db.exec('DROP TRIGGER unavailable')
  const service = await createServer({ store, config, origin: 'https://example.test' })
  t.after(() => service.close())
  const execute = (key: string) =>
    service.inject({
      method: 'POST',
      url: '/api/projects/ONE/commands',
      headers: {
        host: 'example.test',
        authorization: 'Bearer ' + testKey('USER_OPERATOR'),
        'idempotency-key': key,
      },
      payload: { ...close, id, version },
    })
  const key = randomUUID()
  const statuses = (await Promise.all([execute(key), execute(key)])).map((r) => r.statusCode)
  assert.deepEqual(statuses, [200, 200])
  const saved = readEvidence(ctx(), id)
  assert.equal((await execute(randomUUID())).statusCode, 409)
  assert.equal(store.count('ONE', 'evidence'), 1)
  assert.equal(store.history('ONE').length, before + 1)
  assert.deepEqual(readEvidence(ctx(), id), saved)
})
