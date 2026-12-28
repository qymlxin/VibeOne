import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture, settings, testKey } from './fixtures.ts'
import { quality, artifact } from './build-fixture.ts'
import { Runs } from '../apps/server/runs.ts'
import { readiness } from '../apps/server/readiness.ts'
import { createServer } from '../apps/server/server.ts'
import { resourceRevision } from '../apps/server/probes.ts'
import { type CheckId, checkIds, readinessReport } from '../packages/contracts/readiness.ts'

const origin = 'https://work.internal'
test('only a project administrator sees bounded readiness, without any project content or external probes', async (t) => {
  const { config, store, project } = fixture(t)
  config.projects.push({
    ...project,
    id: 'TWO',
    name: 'private',
    members: [{ id: 'viewer', name: 'secret', roles: ['admin'] }],
    intakeKey: undefined,
    github: undefined,
    alertKey: undefined,
    runnerKey: undefined,
  })
  store.atomic(() =>
    store.insert('TWO', 'incident', {
      origin: 'manual',
      severity: 'critical',
      title: 'confidential',
      detail: 'redact',
      status: 'open',
    }),
  )
  const app = await createServer({ config, store, origin })
  t.after(() => app.close())
  const read = (role: string, id = 'ONE') =>
    app.inject({
      url: '/api/projects/' + id + '/readiness',
      headers: { host: 'work.internal', authorization: 'Bearer ' + testKey('USER_' + role) },
    })
  for (const role of ['REVIEWER', 'VIEWER', 'OPERATOR', 'PRODUCT', 'DEVELOPER'])
    assert.equal((await read(role)).statusCode, 403)
  const res = await read('ADMIN')
  assert.equal(res.statusCode, 200)
  assert.equal(res.headers['cache-control'], 'no-store')
  assert.doesNotMatch(
    res.body,
    /work\.internal|example\.org|private|confidential|redact|org\/repo|test-only|USER_ADMIN|RUNNER_KEY|https:\/\//i,
  )
  const report = readinessReport.parse(res.json())
  assert.equal(report.demo, false)
  assert.deepEqual(
    report.checks.map((c) => c.id),
    checkIds,
  )
  assert.equal(report.checks.find((r) => r.id === 'incidents')?.count, 0)
  assert.equal(report.checks.find((r) => r.id === 'examples')?.status, 'blocked')
  assert.equal(
    readinessReport
      .parse((await read('VIEWER', 'TWO')).json())
      .checks.find((r) => r.id === 'incidents')?.status,
    'blocked',
  )
  assert.equal(store.count('ONE', 'probe'), 0)
})
test('a one-person production team is blocked until independent approvals are possible', (t) => {
  const { store, config, project, member } = fixture(t, {
    members: [settings().projects[0]!.members[0]],
    separateReviews: true,
    environments: [
      {
        id: 'stage',
        name: 'internal',
        checks: ['probe'],
        production: true,
        delivery: 'webhook',
        url: 'https://deployment.internal/hook',
        signingKey: 'SIGN_KEY',
        receiptKey: 'SIGN_REPLY',
      },
    ],
  })
  const read = (id: CheckId) =>
    readiness(
      { store, project, member: member('admin') },
      {
        config,
        origin: 'http://localhost:4318',
        runs: new Runs(store),
        chat: { status: () => 'disabled' },
        demo: false,
      },
    ).checks.find((r) => r.id === id)!
  assert.equal(read('separation').status, 'blocked')
  assert.equal(read('https').status, 'blocked')
  assert.equal(read('people').count, 0)
  assert.deepEqual(read('production'), { id: 'production', status: 'blocked', count: 1, total: 1 })
  const resource = project.resources[0]!
  assert.ok(resource.type === 'http')
  resource.acceptance = { kind: 'text', expected: 'ok' }
  assert.equal(read('production').status, 'pending')
  project.members.push({ id: 'second', name: 'member', roles: ['reviewer'] })
  assert.equal(read('separation').status, 'verified')
  assert.equal(read('people').count, 1)
  project.members.pop()
  project.separateReviews = false
  assert.equal(read('separation').status, 'blocked')
  project.environments[0]!.production = false
  assert.equal(read('separation').status, 'pending')
})
test('recent evidence expires, revisions are rechecked and scheduled results never substitute for manual probes', (t) => {
  let now = Date.parse('2026-12-01T00:00:00Z')
  const { store, config, project, member } = fixture(
    t,
    {
      resources: [
        { ...settings().projects[0]!.resources[0], url: 'https://orders.internal/ready' },
      ],
      monitors: [{ id: 'probe', interval: 60, failures: 3, recoveries: 2, severity: 'warning' }],
      quality,
      bot: { provider: 'ark', model: 'private-id', key: 'BOT_KEY' },
      feishu: { appId: 'APP_ONE', secret: 'APP_SECRET', conversations: ['oc_demo'] },
      runnerPolicy: { engines: ['codex'], readOnly: false },
    },
    () => new Date(now).toISOString(),
  )
  const runs = new Runs(store)
  const read = (id: CheckId) =>
    readiness(
      { store, project, member: member('admin') },
      { config, origin, runs, chat: { status: () => 'connected' }, demo: false },
    ).checks.find((r) => r.id === id)!
  assert.equal(read('schedules').status, 'pending')
  assert.equal(read('probes').status, 'pending')
  assert.equal(read('chat').status, 'verified')
  assert.equal(read('sources').status, 'pending')
  assert.equal(read('sources').total, 3)
  assert.equal(read('examples').count, 0)
  assert.equal(read('drafts').status, 'pending')
  runs.claim(project, 'worker', ['claude'])
  assert.equal(read('runners').count, 0)
  runs.claim(project, 'worker', ['codex'])
  assert.equal(read('runners').status, 'verified')
  const r = project.resources[0]!
  const probe = (status: 'healthy' | 'unhealthy') =>
    store.atomic(() =>
      store.insert('ONE', 'probe', {
        resource: r.id,
        startedAt: store.now(),
        resourceRevision: resourceRevision(r),
        latencyMs: 2,
        status,
        checkedBy: member('admin'),
        summary: 'sensitive',
      }),
    )
  probe('unhealthy')
  assert.equal(read('probes').status, 'blocked')
  probe('healthy')
  assert.equal(read('probes').status, 'verified')
  r.name += '-renamed'
  assert.equal(read('probes').status, 'pending')
  probe('healthy')
  store.atomic(() => {
    for (const source of ['cloudevents', 'github', 'feishu'] as const)
      store.insert('ONE', 'intake', {
        source,
        externalId: 'inbound',
        origin: 'internal',
        author: 'internal',
        text: 'customer-message',
        state: 'linked',
      })
    store.event('ONE', member('admin'), {
      type: 'intake.draftReady',
      subject: 'opaque',
      note: 'ark · 1',
    })
    store.insert('ONE', 'run', {
      requirement: 'ONE-1',
      revision: 1,
      engine: 'codex',
      role: 'developer',
      instruction: 'confidential',
      requester: member('product'),
      status: 'succeeded',
      steps: [],
    })
    store.insert('ONE', 'build', {
      requirement: 'ONE-1',
      revision: 1,
      commit: 'a'.repeat(40),
      artifact,
      externalId: 'build-1',
      checks: quality.required.map((name) => ({ name, status: 'passed' })),
      required: quality.required,
      source: quality.source,
      status: 'passed',
      timestamp: store.now(),
      digest: 'd'.repeat(64),
      name: 'build',
    })
  })
  for (const id of ['completed', 'sources', 'builds', 'drafts'] as const)
    assert.equal(read(id).status, 'verified', id)
  project.quality!.requireRunnerTree = true
  assert.equal(read('builds').status, 'pending')
  now += 600001
  assert.equal(read('runners').status, 'blocked')
  assert.equal(read('probes').status, 'pending')
  now += 86400000 * 8
  for (const id of ['completed', 'sources', 'builds', 'drafts'] as const)
    assert.equal(read(id).count, 0, id)
})
