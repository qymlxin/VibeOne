import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { exportAudit } from '../apps/server/audit-export.ts'
import { backup } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../apps/server/store.ts'
import { createServer } from '../apps/server/server.ts'
import { digest, loadConfig } from '../apps/server/config.ts'
import { readAcceptanceProof } from '../apps/server/task-proof.ts'
import { readEvidence } from '../apps/server/evidence.ts'
import { releaseCommand } from '../apps/server/releases.ts'
import { Probes } from '../apps/server/probes.ts'
import { Problem } from '../apps/server/errors.ts'
import { deliverySnapshot } from '../packages/contracts/evidence.ts'
import { criteriaMap } from '../packages/contracts/criteria-map.ts'
import type { ReleaseCommand } from '../packages/contracts/commands.ts'
import { loopback, sampleDesign, scenario, settings, testKey, type WithoutRef } from './fixtures.ts'

const back = {
  type: 'review.decide' as const,
  outcome: 'return' as const,
  reopened: ['T-1'],
  reason: 'Investigate the filter',
}
const firstEvidence = 'A private completion · first\n<em>original</em>'
// The fixture calls work() directly to recreate a completion accepted by an earlier server.
const legacyCompletion = 'private before\0suffix\r\n中文\t🧑‍💻\0end\ufffd'
const checkText = 'Private acceptance trace'
const submit = { type: 'review.submit' as const, evidence: 'private change' }
const done = (evidence: string) =>
  ({ type: 'task.move', taskId: 'T-1', status: 'done', evidence }) as const
function prepared(
  t: TestContext,
  options: Record<string, unknown> = {},
  clock?: () => string,
  completion = firstEvidence,
) {
  const s = scenario(t, { ...options, separateReviews: true }, clock)
  const { advance, change } = s
  advance('design')
  change({ type: 'design.save', value: sampleDesign }, 'developer')
  for (const [index, criterionIndices] of [[0, 1], [0], undefined].entries()) {
    change(
      {
        type: 'task.save',
        value: {
          title: 'Private task ' + index,
          role: 'backend',
          owner: 'developer',
          dependencies: [],
          criterionIndices,
        },
      },
      'product',
    )
  }
  change({ type: 'review.submit' }, 'product')
  advance('development')
  change({ type: 'task.reassign', taskId: 'T-1', owner: 'admin', reason: 'New owner' }, 'product')
  change(done(completion), 'admin')
  advance('acceptance')
  change({ type: 'review.check', criterion: 0, verdict: 'failed', evidence: checkText }, 'reviewer')
  return s
}
const unavailable = (e: unknown) => e instanceof Problem && e.statusCode === 404

test('acceptance records a linked task once before resetting it and never borrows a current owner or proof', (t) => {
  const { read, id, ctx, store, change, advance } = prepared(t)
  const atReturn = read(),
    revision = String(atReturn.submittedRevision)
  const original = () => readAcceptanceProof(ctx('viewer'), { id, revision, task: 'T-1' })
  assert.throws(original, unavailable)
  store.db.exec(
    "CREATE TEMP TRIGGER reject_decision BEFORE INSERT ON audit WHEN NEW.type='review.decide' BEGIN SELECT RAISE(ABORT,'rejected'); END",
  )
  assert.throws(() => change(back, 'reviewer'), /rejected/)
  assert.deepEqual(read(), atReturn)
  store.db.exec('DROP TRIGGER reject_decision')
  change(back, 'reviewer')
  const returned = read().decisions.at(-1)!
  const states = returned.acceptance!.linkedTasks!
  assert.deepEqual(
    states.map((task) => task.id),
    ['T-1', 'T-2'],
  )
  assert.deepEqual(states[0], {
    id: 'T-1',
    status: 'done',
    owner: 'admin',
    completedBy: 'admin',
    evidenceSha256: digest(firstEvidence),
    sequence: atReturn.tasks[0]?.completionSequence,
  })
  assert.equal(read().tasks[0]?.status, 'todo')
  assert.doesNotMatch(JSON.stringify(states), /Private|original|filter|private/)
  const rows = criteriaMap(returned.acceptance!.criteria, read().designs[0]!.submittedPlan!, states)
  assert.deepEqual(
    rows.map((r) => r.tasks.length),
    [2, 1],
  )
  assert.equal(rows[0]?.tasks[0]?.owner, 'admin')
  assert.equal(rows[1]?.tasks[0]?.status, 'done')
  assert.equal(original().evidence, firstEvidence)
  change(
    { type: 'task.reassign', taskId: 'T-1', owner: 'developer', reason: 'Return to author' },
    'product',
  )
  change(done('A new completion'), 'developer')
  change(submit, 'developer')
  advance('release')
  const latest = read().decisions.at(-1)!
  assert.equal(latest.acceptance?.linkedTasks?.[0]?.owner, 'developer')
  assert.equal(
    readAcceptanceProof(ctx(), { id, task: 'T-1', revision: String(latest.revision) }).evidence,
    'A new completion',
  )
  assert.equal(original().evidence, firstEvidence)
  assert.deepEqual(
    read().decisions.find((d) => d.stage === 'acceptance'),
    returned,
  )
  assert.equal(read().designs[0]?.submittedPlan?.[0]?.owner, 'developer')
  const changed = read()
  delete changed.designs[0]!.submittedPlan![0]!.criterionIndices
  store.atomic(() => store.save('ONE', 'requirement', changed))
  assert.throws(original, unavailable)
})

test('only members of the same project can read a completion linked to the exact acceptance submission', async (t) => {
  const { store, read, change, id } = prepared(t)
  const input = settings()
  const first = input.projects[0]!
  input.projects.push({
    ...first,
    id: 'TWO',
    runnerKey: 'SECOND_RUNNER',
    alertKey: 'SECOND_ALERT',
    intakeKey: 'SECOND_INTAKE',
    github: { secret: 'SECOND_GITHUB', repository: 'org/two' },
    members: first.members.filter((member) => member.id !== 'developer'),
  })
  const app = await createServer({
    config: loadConfig(input, testKey),
    store,
    origin: 'https://criteria.example.test',
  })
  t.after(() => app.close())
  change(back, 'reviewer')
  const returned = read().decisions.at(-1)!
  const revision = String(returned.revision)
  const path = (task = 'T-1', version = revision, project = 'ONE', item = id) =>
    '/api/projects/' + project + '/requirements/' + item + '/acceptance/' + version + '/' + task
  const get = (url: string, secret = 'USER_VIEWER') =>
    app.inject({
      url,
      method: 'GET',
      headers: { host: 'criteria.example.test', authorization: 'Bearer ' + testKey(secret) },
    })
  store.atomic(() => {
    store.insert('TWO', 'requirement', read(), id)
    store.insert('ONE', 'requirement', read(), 'OTHER')
  })
  const found = await get(path())
  assert.equal(found.statusCode, 200)
  assert.equal(found.headers['cache-control'], 'no-store')
  assert.equal(found.json().evidence, firstEvidence)
  assert.deepEqual(Object.keys(found.json()).sort(), ['actor', 'at', 'evidence', 'sequence'])
  assert.doesNotMatch(found.body, /Private task|Private acceptance|private change|PR #55/)
  assert.equal((await get(path(), 'RUNNER_KEY')).statusCode, 401)
  assert.equal((await get(path('T-1', revision, 'TWO'), 'USER_DEVELOPER')).statusCode, 404)
  assert.equal((await get(path('T-1', '-1'))).statusCode, 400)
  for (const url of [
    path('T-3'),
    path('T-404'),
    path('T-1', String(returned.rework!.revision)),
    path('T-1', revision, 'TWO'),
    path('T-1', revision, 'ONE', 'OTHER'),
  ]) {
    const missing = await get(url)
    assert.equal(missing.statusCode, 404)
    assert.doesNotMatch(missing.body, /private|original|PR #55/i)
  }
  const state = returned.acceptance!.linkedTasks![0]!
  store.db
    .prepare("UPDATE audit SET note=note||'modified' WHERE project='ONE' AND seq=?")
    .run(state.sequence!)
  assert.equal((await get(path())).statusCode, 404)
  assert.equal((await get(path('T-2'))).statusCode, 200)
})

test('a legacy completion remains byte-exact in the audit, return and acceptance views', async (t) => {
  const { read, change, store: source, id, config } = prepared(t, {}, undefined, legacyCompletion)
  const { submittedRevision, tasks } = read()
  const task = tasks[0]!
  const seq = task.completionSequence
  const prefix = task.id + ' · ' + task.title + ' · '
  change(back, 'reviewer')
  const { version } = read()
  const folder = mkdtempSync(join(tmpdir(), 'vo-planning-proof-'))
  const path = join(folder, 'legacy.sqlite')
  await backup(source.db, path)
  const store = new Store(path)
  t.after(() => {
    store.close()
    rmSync(folder, { recursive: true, force: true })
  })
  const app = await createServer({ store, config, origin: 'https://criteria.example.test' })
  t.after(() => app.close())
  const get = (path: string) =>
    app.inject({
      method: 'GET',
      url: '/api/projects/ONE/' + path,
      headers: { host: 'criteria.example.test', authorization: 'Bearer ' + testKey('USER_VIEWER') },
    })
  const base = 'requirements/' + id
  const proofPaths = [
    base + '/acceptance/' + submittedRevision + '/T-1',
    base + '/rework/' + version + '/T-1',
  ]
  for (const path of proofPaths) {
    const response = await get(path)
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.json().evidence, legacyCompletion)
    assert.equal(response.json().sequence, seq)
  }
  const full = prefix + legacyCompletion
  const entry = store.history('ONE', { requirement: id, query: 'suffix' })[0]
  assert.equal(entry?.note, full)
  const detail = (await get(base)).json()
  assert.deepEqual(
    detail.events.find((r: { seq: number }) => r.seq === seq),
    entry,
  )
  const audit = (await get('queue?kind=audit&q=suffix')).json()
  assert.deepEqual(audit.items, [entry])
  assert.equal(audit.total, 1)
  assert.doesNotMatch(JSON.stringify(exportAudit(store, 'ONE', {})), /suffix|private/i)

  // The final U+FFFD must be encoded correctly, not substituted after a decoding error.
  const badByte = Buffer.concat([Buffer.from(full.slice(0, -1)), Buffer.from([0xff])])
  const replace = store.db.prepare('UPDATE audit SET note=CAST(? AS TEXT) WHERE seq=?')
  for (const bad of [Buffer.from(full.replace('suffix', 'changed')), badByte]) {
    replace.run(bad, seq!)
    for (const path of proofPaths) {
      const response = await get(path)
      assert.equal(response.statusCode, 404)
      assert.doesNotMatch(response.body, /suffix|changed|private/i)
    }
  }
})

test('delivery evidence joins the frozen plan, decision checkpoints and criterion check by revision without prose', async (t) => {
  let now = Date.now()
  const url = await loopback(t, (_req, res) => res.writeHead(200).end())
  const { advance, change, ctx, store, id, read, config } = prepared(
    t,
    {
      resources: [
        { id: 'probe', name: 'API', owner: 'Ops', environment: 'stage', type: 'http', url },
      ],
    },
    () => new Date(now).toISOString(),
    legacyCompletion,
  )
  change(back, 'reviewer')
  const first = read().decisions.at(-1)!
  change(done('second evidence'), 'developer')
  advance('release')
  const act = (c: WithoutRef<ReleaseCommand>) =>
    store.atomic(() => releaseCommand(ctx('operator'), { ...c, id, version: read().version }))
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
  const decisions = snapshot.decisions.filter((d) => d.stage === 'acceptance')
  assert.equal(decisions.length, 2)
  assert.deepEqual(decisions[0]?.linkedTasks, first.acceptance?.linkedTasks)
  assert.equal(decisions[0]?.linkedTasks?.[0]?.evidenceSha256, digest(legacyCompletion))
  assert.equal(decisions[0]?.rework?.prior[0]?.evidenceSha256, digest(legacyCompletion))
  assert.equal(decisions[1]?.linkedTasks?.[0]?.evidenceSha256, digest('second evidence'))
  const plan = snapshot.designs.find((d) => d.revision === decisions[0]?.designRevision)?.plan
  assert.deepEqual(
    plan?.map((t) => t.criterionIndices),
    [[0, 1], [0], undefined],
  )
  assert.deepEqual(
    snapshot.tasks.map((t) => t.criterionIndices),
    [[0, 1], [0], undefined],
  )
  assert.equal(
    snapshot.checks.find((c) => c.revision === first.revision && c.criterion === 0)?.evidenceSha256,
    digest(checkText),
  )
  assert.doesNotMatch(
    JSON.stringify(snapshot),
    /Private|private|suffix|original|second evidence|文件可用|脱敏已生效/,
  )
  const bad = structuredClone(snapshot)
  bad.designs[0]!.plan![0]!.criterionIndices = [0, 0]
  assert.equal(deliverySnapshot.safeParse(bad).success, false)
  const legacy = structuredClone(snapshot)
  for (const row of legacy.decisions) delete row.linkedTasks
  for (const task of [...legacy.tasks, ...legacy.designs[0]!.plan!]) delete task.criterionIndices
  const sha256 = digest(JSON.stringify(legacy))
  store.db
    .prepare(
      "UPDATE records SET body=json_set(body,'$.snapshot',json(?),'$.sha256',?) WHERE project='ONE' AND kind='evidence' AND id=?",
    )
    .run(JSON.stringify(legacy), sha256, id)
  assert.deepEqual(readEvidence(ctx('viewer'), id), { snapshot: legacy, sha256 })
})
