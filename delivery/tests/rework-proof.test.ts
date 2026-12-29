import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from '../apps/server/server.ts'
import { digest, loadConfig } from '../apps/server/config.ts'
import { readReworkProof } from '../apps/server/rework.ts'
import { readEvidence } from '../apps/server/evidence.ts'
import { Problem } from '../apps/server/errors.ts'
import { releaseCommand } from '../apps/server/releases.ts'
import { Probes } from '../apps/server/probes.ts'
import { deliverySnapshot } from '../packages/contracts/evidence.ts'
import type { ReleaseCommand } from '../packages/contracts/commands.ts'
import { loopback, settings, scenario, testKey, type WithoutRef } from './fixtures.ts'

const review = {
  type: 'review.decide',
  outcome: 'return',
  reason: 'Private return reason',
  reopened: ['T-1'],
} as const
const revise = () => ({ ...review, reopened: [...review.reopened] })
const reset = { type: 'task.move', taskId: 'T-1', status: 'todo' } as const
const finish = (evidence: string) => ({ ...reset, status: 'done', evidence }) as const
const unavailable = (e: unknown) => e instanceof Problem && e.statusCode === 404

test('a member requests exactly one verified historical completion by requirement, return version and task', async (t) => {
  const { advance, store, id, change, read, member } = scenario(t)
  const settingsInput = settings()
  const first = settingsInput.projects[0]!
  settingsInput.projects.push({
    ...first,
    id: 'TWO',
    runnerKey: 'RUN_ALT',
    alertKey: 'ALERT_ALT',
    intakeKey: 'INTAKE_ALT',
    github: { secret: 'GITHUB_ALT', repository: 'org/other' },
    members: first.members.filter((m) => m.id !== 'developer'),
  })
  const config = loadConfig(settingsInput, testKey)
  const app = await createServer({ store, config, origin: 'https://review.example.test' })
  t.after(() => app.close())
  advance('development')
  const evidence = 'PRIVATE MR · abc123\n<em>原始证据</em>\n第二行'
  change(finish(evidence), 'developer')
  const completion = store.history('ONE', { requirement: id })[0]!
  advance('acceptance')
  change(
    {
      type: 'review.check',
      criterion: 0,
      verdict: 'failed',
      evidence: 'Confidential acceptance evidence',
    },
    'reviewer',
  )
  change(revise(), 'reviewer')
  const version = read().version
  const url = (revision = String(version), task = 'T-1', project = 'ONE', ref = id) =>
    '/api/projects/' + project + '/requirements/' + ref + '/rework/' + revision + '/' + task
  const get = (url: string, key = 'USER_VIEWER') =>
    app.inject({
      method: 'GET',
      url,
      headers: { host: 'review.example.test', authorization: 'Bearer ' + testKey(key) },
    })
  store.atomic(() => {
    store.insert('TWO', 'requirement', read(), id)
    store.insert('ONE', 'requirement', read(), 'OTHER')
    for (let i = 0; i < 120; i++)
      store.event('ONE', member('product'), {
        type: 'comment.add',
        requirement: id,
        subject: id,
        note: 'later comment',
      })
  })
  assert.ok(!store.history('ONE', { requirement: id }).some((e) => e.seq === completion.seq))
  const result = await get(url())
  assert.equal(result.statusCode, 200)
  assert.equal(result.headers['cache-control'], 'no-store')
  assert.deepEqual(result.json(), {
    at: completion.at,
    actor: completion.actor,
    sequence: completion.seq,
    evidence,
  })
  assert.doesNotMatch(
    result.body,
    /Confidential|acceptance|Private return reason|PR #55|owner|title|checks|digest/,
  )
  assert.equal((await get(url(), 'RUNNER_KEY')).statusCode, 401)
  assert.equal((await get(url(undefined, undefined, 'TWO'), 'USER_DEVELOPER')).statusCode, 404)
  for (const path of [
    url(String(version - 1)),
    url(String(version + 1)),
    url(undefined, 'T-3'),
    url(undefined, 'T-1', 'TWO'),
    url(undefined, 'T-1', 'ONE', 'OTHER'),
    url(undefined, 'T-1', 'ONE', 'MISSING'),
  ]) {
    const response = await get(path)
    assert.equal(response.statusCode, 404)
    assert.doesNotMatch(response.body, /PRIVATE|abc123|Confidential|PR #55/)
  }
  for (const invalid of ['0', '-1', '1e1', '01', '9007199254740992', 'foo'])
    assert.equal((await get(url(invalid))).statusCode, 400)
  const down = await get(url(undefined, 'T-2'))
  assert.equal(down.statusCode, 200)
  assert.equal(down.json().evidence, 'PR #55')
  assert.doesNotMatch(down.body, /PRIVATE/)
  change(finish('NEW MR'), 'developer')
  advance('codeReview')
  change(revise(), 'reviewer')
  assert.equal((await get(url(String(read().version)))).json().evidence, 'NEW MR')
  assert.deepEqual((await get(url())).json(), result.json())
})

test('proof lookup fails closed on mismatched actor, action, subject, task, digest or a missing link', (t) => {
  const { advance, read, store, ctx, id, change } = scenario(t)
  advance('development')
  change(finish('Private details'), 'developer')
  const event = store.history('ONE', { requirement: id })[0]!
  change(reset, 'developer')
  const revision = String(read().version)
  const get = () => readReworkProof(ctx('viewer'), { id, revision, task: 'T-1' })
  assert.equal(get().evidence, 'Private details')
  const replace = store.db.prepare('UPDATE audit SET actor=?,type=?,subject=?,note=? WHERE seq=?')
  for (const entry of [
    { ...event, actor: { id: 'admin', name: event.actor.name } },
    { ...event, type: 'comment.add' },
    { ...event, subject: 'OTHER' },
    { ...event, note: event.note.replace('T-1', 'T-2') },
    { ...event, note: event.note + '!' },
  ]) {
    replace.run(JSON.stringify(entry.actor), entry.type, entry.subject, entry.note, entry.seq)
    assert.throws(get, unavailable)
  }
  replace.run(JSON.stringify(event.actor), event.type, event.subject, event.note, event.seq)
  assert.equal(get().evidence, 'Private details')
  change(finish('new proof'), 'developer')
  change(reset, 'developer')
  assert.throws(get, unavailable)
  const second = String(read().version)
  const latest = () => readReworkProof(ctx(), { id, revision: second, task: 'T-1' })
  const proof = latest()
  assert.equal(proof.evidence, 'new proof')
  assert.throws(() => readReworkProof(ctx(), { id, revision: second, task: 'T-2' }), unavailable)
  store.db.prepare('DELETE FROM audit WHERE seq=?').run(proof.sequence)
  assert.throws(latest, unavailable)
  advance('codeReview')
  assert.equal(read().lastManualRework, undefined)
  const old = read()
  delete old.tasks[0]!.completionSequence
  store.atomic(() => store.save('ONE', 'requirement', old))
  change(revise(), 'reviewer')
  assert.throws(
    () => readReworkProof(ctx(), { id, revision: String(read().version), task: 'T-1' }),
    unavailable,
  )
})

test('accepted rework freezes selected task IDs and checksums without retaining old test prose', async (t) => {
  let now = Date.now()
  const url = await loopback(t, (_req, res) => res.writeHead(200).end())
  const { advance, change, ctx, store, id, read, config } = scenario(
    t,
    {
      resources: [
        { id: 'probe', name: 'API', owner: 'Ops', environment: 'stage', type: 'http', url },
      ],
    },
    () => new Date(now).toISOString(),
  )
  advance('development')
  change(finish('Private prior proof'), 'developer')
  const sequence = read().tasks[0]?.completionSequence
  advance('acceptance')
  change(
    { type: 'review.check', criterion: 0, verdict: 'failed', evidence: 'Private prior test' },
    'reviewer',
  )
  change(revise(), 'reviewer')
  const returned = read().decisions.at(-1)!
  advance('release')
  const act = (c: WithoutRef<ReleaseCommand>) =>
    store.atomic(() => releaseCommand(ctx(), { ...c, id, version: read().version }))
  act({ type: 'release.rework', reason: 'Fix before dispatch' })
  assert.ok(read().tasks.every((t) => !t.completionSequence && t.status === 'todo'))
  assert.equal(read().decisions.at(-1)?.rework, undefined)
  advance('release')
  act({
    type: 'release.plan',
    environment: 'stage',
    artifact: 'orders:v2',
    fallback: 'orders:v1',
    strategy: 'canary',
  })
  store.atomic(() =>
    releaseCommand(ctx('reviewer'), {
      type: 'release.decide',
      outcome: 'approve',
      reason: 'approved',
      id,
      version: read().version,
    }),
  )
  act({ type: 'release.dispatch' })
  act({
    type: 'release.receipt',
    attempt: read().releases.at(-1)!.attempts.at(-1)!.id,
    success: true,
    evidence: 'deployed',
  })
  now += 1000
  await new Probes().run(ctx('operator'), config, 'probe')
  act({ type: 'release.close', evidence: 'healthy' })
  const { snapshot } = readEvidence(ctx('viewer'), id)
  const record = snapshot.decisions.find((d) => d.stage === 'acceptance' && d.outcome === 'return')!
  assert.deepEqual(record.rework, returned.rework)
  assert.deepEqual(record.reopened, ['T-1', 'T-2'])
  assert.deepEqual(record.rework?.selected, ['T-1'])
  assert.equal(record.rework?.prior[0]?.sequence, sequence)
  assert.equal(record.rework?.prior[0]?.evidenceSha256, digest('Private prior proof'))
  assert.ok(snapshot.checks.some((c) => c.evidenceSha256 === digest('Private prior test')))
  assert.doesNotMatch(JSON.stringify(snapshot), /Private|PR #55|evidence":|name":/)
  assert.equal(
    readReworkProof(ctx(), { id, revision: String(record.rework!.revision), task: 'T-1' }).evidence,
    'Private prior proof',
  )
  const altered = structuredClone(snapshot)
  Object.assign(altered.decisions.find((d) => d.rework)!.rework!.prior[0]!, {
    evidence: 'Private prior proof',
  })
  assert.equal(deliverySnapshot.safeParse(altered).success, false)
  const legacy = structuredClone(snapshot)
  for (const decision of legacy.decisions) delete decision.rework
  const sha256 = digest(JSON.stringify(legacy))
  store.db
    .prepare(
      "UPDATE records SET body=json_set(body,'$.snapshot',json(?),'$.sha256',?) WHERE project='ONE' AND kind='evidence' AND id=?",
    )
    .run(JSON.stringify(legacy), sha256, id)
  assert.deepEqual(readEvidence(ctx('viewer'), id), { snapshot: legacy, sha256 })
})
