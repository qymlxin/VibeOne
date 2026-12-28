import assert from 'node:assert/strict'
import { Webhook } from 'standardwebhooks'
import { readFileSync } from 'node:fs'
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import {
  buildFinished,
  deploymentReceipt,
  intakeRequested,
} from '../packages/plugin-sdk/src/index.ts'
import { linkedRequirements } from '../packages/contracts/links.ts'
import type { Detail, Page } from '../packages/contracts/views.ts'
import type { Applied, Command } from '../packages/contracts/commands.ts'
import type { AuditEvent, Probe } from '../packages/contracts/model.ts'
import { Store } from '../apps/server/store.ts'
import { deliveryEvidence } from '../packages/contracts/evidence.ts'
import { loadConfig, digest } from '../apps/server/config.ts'
import { createServer } from '../apps/server/server.ts'
import { client, partner } from './partner-lab.ts'

const project = 'SHOP',
  environment = 'live'
const source = 'urn:lab:orders-ci'
const roles = ['admin', 'product', 'developer', 'reviewer', 'tester', 'operator', 'viewer'] as const
type Role = (typeof roles)[number]
const keys = new Map<string, string>([['GITLAB', 'whsec_' + randomBytes(32).toString('base64')]])
const secret = (name: string) => {
  if (!keys.has(name)) keys.set(name, randomBytes(32).toString('base64url'))
  return keys.get(name)!
}
const member = (role: Role) => secret('MEMBER_' + role.toUpperCase())
const context = { source, id: 'build-1', time: new Date().toISOString(), subject: 'orders-1' }
const partnerService = await partner(
  project,
  environment,
  secret('PIPE_SIGN'),
  secret('EVENT_SIGN'),
)
const directory = mkdtempSync(join(tmpdir(), 'vibeone-lab-'))
const db = join(directory, 'delivery.sqlite')
const store = new Store(db)
async function start() {
  const config = loadConfig(
    {
      users: roles.map((id) => ({ id, key: 'MEMBER_' + id.toUpperCase() })),
      projects: [
        {
          id: project,
          name: 'Local integration exercise',
          members: roles.map((id) => ({
            id,
            name: id,
            roles:
              id === 'tester'
                ? ['reviewer']
                : id === 'operator' || id === 'developer'
                  ? [id, 'reviewer']
                  : [id],
          })),
          separateReviews: true,
          intakeKey: 'TICKETS',
          alertKey: 'ALERTS',
          github: { secret: 'ISSUES', repository: 'sample/orders' },
          jira: {
            site: 'https://example.atlassian.net',
            projectId: '10007',
            projectKey: 'SHOP',
            label: 'delivery',
            secret: 'JIRA_INTAKE_KEY',
          },
          gitlab: {
            secret: 'GITLAB',
            projectId: 42,
            projectUrl: 'https://gitlab.example/orders/team/shop',
          },
          quality: { key: 'BUILDS', source, package: 'orders', required: ['unit', 'smoke'] },
          promotionPath: ['preview', environment],
          environments: [
            {
              id: 'preview',
              name: 'Simulated pre-production',
              production: false,
              delivery: 'manual',
              checks: ['preview-ready'],
            },
            {
              id: environment,
              name: 'Simulated pipeline',
              production: true,
              delivery: 'webhook',
              url: partnerService.url + '/pipeline',
              signingKey: 'PIPE_SIGN',
              receiptKey: 'PIPE_REPLY',
              checks: ['ready'],
            },
          ],
          resources: [
            {
              id: 'preview-ready',
              environment: 'preview',
              name: 'Preview workload',
              type: 'http',
              url: partnerService.url + '/ready',
              owner: 'operator',
            },
            {
              id: 'ready',
              environment,
              name: 'Local workload',
              acceptance: { kind: 'text', expected: 'OK' },
              type: 'http',
              url: partnerService.url + '/ready',
              owner: 'operator',
            },
          ],
          subscriptions: [
            {
              id: 'lab',
              name: 'Lab subscriber',
              url: partnerService.url + '/events',
              signingKey: 'EVENT_SIGN',
              events: ['release'],
            },
          ],
        },
      ],
    },
    secret,
  )
  const app = await createServer({ config, store, origin: 'http://127.0.0.1', background: true })
  try {
    const address = await app.listen({ host: '127.0.0.1', port: 0 })
    return await exercise(client(Number(new URL(address).port)))
  } finally {
    await app.close()
  }
}
type WithoutRef<T> = T extends { id: string; version: number } ? Omit<T, 'id' | 'version'> : never
async function exercise(call: ReturnType<typeof client>) {
  const api = '/api/projects/' + project,
    hook = '/api/hooks/' + project
  const media = { 'content-type': 'application/cloudevents+json' }
  const command = (role: Role, data: Command, expected = 200) =>
    call<Applied>(api + '/commands', member(role), data, {
      headers: { 'idempotency-key': randomUUID() },
      expected,
    })
  const ticket = intakeRequested(
    { ...context, source: 'urn:lab:helpdesk', id: 'ticket-1', subject: 'support/1' },
    { author: 'Support', text: 'Export a filtered order list' },
  )
  const intake = () =>
    call<{ id: string; duplicate: boolean }>(hook + '/intake', secret('TICKETS'), ticket, {
      headers: media,
    })
  const first = await intake()
  assert.equal(first.duplicate, false)
  assert.equal((await intake()).duplicate, true)
  const issue = {
    action: 'opened',
    repository: { full_name: 'sample/orders' },
    issue: {
      number: 11,
      title: 'Export selection',
      body: 'Preserve the selected filter',
      user: { login: 'support' },
    },
  }
  const signature =
    'sha256=' + createHmac('sha256', secret('ISSUES')).update(JSON.stringify(issue)).digest('hex')
  const second = await call<{ id: string }>(hook + '/github', '', issue, {
    headers: { 'x-github-event': 'issues', 'x-hub-signature-256': signature },
  })
  const workItem = JSON.parse(
    readFileSync(new URL('../deploy/examples/gitlab.json', import.meta.url), 'utf8'),
  )
  const deliveryId = randomUUID(),
    at = new Date()
  const glHeaders = {
    'webhook-id': deliveryId,
    'webhook-timestamp': String(Math.floor(at.getTime() / 1000)),
    'webhook-signature': new Webhook(secret('GITLAB')).sign(
      deliveryId,
      at,
      JSON.stringify(workItem),
    ),
  }
  const sendIssue = () =>
    call<{ id: string; duplicate: boolean }>(hook + '/gitlab', '', workItem, { headers: glHeaders })
  const third = await sendIssue()
  assert.equal(third.duplicate, false)
  assert.deepEqual(await sendIssue(), { ...third, duplicate: true })
  const jira = JSON.parse(
    readFileSync(new URL('../deploy/examples/jira.json', import.meta.url), 'utf8'),
  )
  const sendJira = () =>
    call<{ id: string; duplicate: boolean }>(hook + '/jira', '', jira, {
      headers: {
        'x-hub-signature':
          'sha256=' +
          createHmac('sha256', secret('JIRA_INTAKE_KEY'))
            .update(JSON.stringify(jira))
            .digest('hex'),
      },
    })
  const fourth = await sendJira()
  assert.equal(fourth.duplicate, false)
  assert.deepEqual(await sendJira(), { ...fourth, duplicate: true })
  const filtered = await call<Page<{ id: string }>>(
    api + '/queue?kind=intake&scope=pending&source=jira',
    member('product'),
  )
  assert.equal(filtered.total, 1)
  assert.equal(filtered.items[0]?.id, fourth.id)
  console.info(
    '1/6  Jira Cloud, GitLab, GitHub and CloudEvents tickets accepted. Duplicates ignored.',
  )
  const created = await command('product', {
    type: 'requirement.create',
    questions: ['Include archived orders?'],
    items: [first.id, second.id, third.id, fourth.id],
    value: {
      title: 'Filtered orders',
      description: 'Export current selection.',
      criteria: ['Only filtered rows are returned'],
      priority: 1,
      owner: 'product',
    },
  })
  const id = created.id
  let version = created.version!
  const detail = () => call<Detail>(api + '/requirements/' + id, member('viewer'))
  async function change(role: Role, action: WithoutRef<Command>, expected = 200) {
    const response = await command(role, { id, version, ...action }, expected)
    if (expected === 200) version = response.version!
  }
  assert.deepEqual((await detail()).sources.map((s) => s.source).sort(), [
    'cloudevents',
    'github',
    'gitlab',
    'jira',
  ])
  await change('viewer', { type: 'requirement.confirm' }, 403)
  await change('product', { type: 'requirement.confirm' }, 409)
  await change('product', {
    type: 'requirement.answer',
    questionId: 'Q-1',
    outcome: 'excluded',
    note: 'Excluded archive data',
  })
  await change('product', { type: 'requirement.confirm' })
  await change('developer', {
    type: 'design.save',
    value: {
      solution: 'Stream the authorized subset',
      validation: 'Lab exercise for filter states',
      risks: 'Limit export size',
    },
  })
  await change('developer', {
    type: 'task.import',
    items: [
      { title: 'Export endpoint', role: 'backend', after: [] },
      { title: 'Coverage', role: 'qa', after: [0] },
    ],
    owner: 'developer',
  })
  await change('developer', { type: 'review.submit' })
  const approve = {
    type: 'review.decide',
    outcome: 'approve',
    reason: 'Checked approved scope',
  } as const
  const findingNote = 'Check the archived filter is applied before export'
  const findingReply = 'Verified archived records are excluded'
  const findingProof = 'Rechecked with an archived fixture'
  await change('reviewer', { type: 'review.open', anchor: 'task:T-1', note: findingNote })
  await change('reviewer', approve, 409)
  await change('developer', {
    type: 'review.respond',
    finding: 'R-1',
    action: 'reply',
    note: findingReply,
  })
  const verifyFinding = {
    type: 'review.respond',
    finding: 'R-1',
    action: 'resolve',
    note: findingProof,
  } as const
  await change('developer', verifyFinding, 403)
  await change('reviewer', verifyFinding)
  await change('reviewer', approve)
  await change(
    'tester',
    { type: 'task.move', taskId: 'T-2', status: 'done', evidence: 'Premature' },
    409,
  )
  await change('developer', {
    type: 'task.move',
    taskId: 'T-1',
    status: 'done',
    evidence: 'Lab change 51',
  })
  await change('tester', {
    type: 'task.move',
    taskId: 'T-2',
    status: 'done',
    evidence: 'Lab test 52',
  })
  console.info('2/6  Merged four sources. Checked roles, review and task dependencies.')
  const artifact = 'pkg:oci/orders@sha256%3A' + 'f'.repeat(64)
  const build = buildFinished(context, artifact, {
    requirement: id,
    revision: version,
    commit: 'a'.repeat(40),
    checks: [
      { name: 'unit', status: 'passed' },
      { name: 'smoke', status: 'passed' },
    ],
  })
  await change('developer', { type: 'review.submit', evidence: 'Lab change 51' }, 409)
  const report = await call<{ id: string; status: string }>(
    hook + '/builds',
    secret('BUILDS'),
    build,
    { headers: media },
  )
  assert.equal(report.status, 'passed')
  await change('developer', { type: 'review.submit', build: report.id, evidence: 'Lab change 51' })
  await change('developer', approve, 403)
  await change('tester', approve, 403)
  await change('reviewer', approve)
  await change('tester', approve, 403)
  await change('reviewer', approve, 409)
  const tested = {
    type: 'review.check',
    criterion: 0,
    verdict: 'passed',
    evidence: 'Compared staging results to the reference CSV',
  } as const
  await change('tester', tested, 403)
  await change('reviewer', {
    ...tested,
    verdict: 'blocked',
    evidence: 'Waiting for the staging dataset',
  })
  await change('reviewer', approve, 409)
  await change('reviewer', tested)
  await change('reviewer', { ...approve, reason: 'Lab acceptance result' })
  assert.equal((await detail()).item.decisions.at(-1)?.acceptance?.checks.length, 2)
  assert.equal((await detail()).item.build?.artifact, artifact)
  console.info('3/6  Bound the CDEvents build to code review and acceptance.')
  const plan = {
    type: 'release.plan',
    environment,
    artifact,
    fallback: 'orders:v1',
    strategy: 'Local receiver only',
  } as const
  await change('operator', plan, 409)
  await change('operator', { ...plan, environment: 'preview' })
  await change('reviewer', {
    type: 'release.decide',
    outcome: 'approve',
    reason: 'Verified preview target',
  })
  await change('operator', { type: 'release.dispatch' })
  const preview = (await detail()).item.releases.at(-1)!.attempts[0]!
  await change('operator', {
    type: 'release.receipt',
    attempt: preview.id,
    success: true,
    evidence: 'Preview ready',
  })
  await delay(5)
  const measured = await call<Probe>(api + '/probes/preview-ready', member('operator'), {})
  assert.equal(measured.attempt, preview.id)
  await change('operator', { type: 'release.close', evidence: 'Skip live step' }, 409)
  await change('operator', {
    type: 'release.promote',
    nextEnvironment: environment,
    evidence: 'Preview verified',
  })
  const passed = await detail()
  assert.equal(passed.item.stage, 'release')
  assert.equal(passed.promotion?.index, 1)
  assert.ok(!passed.hasEvidence)
  await change('operator', plan)
  await change('operator', { type: 'release.decide', outcome: 'approve', reason: 'Applicant' }, 403)
  await change('reviewer', {
    type: 'release.decide',
    outcome: 'approve',
    reason: 'Checked artifact and fallback',
  })
  await change('operator', { type: 'release.dispatch' })
  const job = await partnerService.firstRequest()
  assert.equal(job.artifact, artifact)
  assert.equal(job.action, 'deploy')
  assert.equal((await detail()).item.stage, 'release')
  const reply = deploymentReceipt(job, true, 'Lab receiver verified artifact')
  await call(hook + '/receipts/' + environment, secret('PIPE_SIGN'), reply, { expected: 401 })
  await call(hook + '/receipts/' + environment, secret('PIPE_REPLY'), reply)
  const replay = await call<{ duplicate: boolean }>(
    hook + '/receipts/' + environment,
    secret('PIPE_REPLY'),
    reply,
  )
  assert.ok(replay.duplicate)
  assert.equal((await detail()).item.stage, 'observation')
  console.info(
    '4/6  Promoted one verified build from preview. Verified independent approvals, signed dispatch and callback replay.',
  )
  const probe = async () => {
    await delay(5)
    const record = await call<Probe>(api + '/probes/ready', member('operator'), {})
    assert.equal(record.status, 'healthy')
    assert.equal(record.attempt, job.attempt)
    assert.deepEqual(record.business, { kind: 'text', status: 200 })
  }
  await probe()
  const alert = {
    fingerprint: 'lab-1',
    startsAt: new Date().toISOString(),
    labels: {
      severity: 'warning',
      alertname: 'OrderLatency',
      vibeone_requirement: id,
      vibeone_resource: 'ready',
    },
  }
  const notify = (status: string) =>
    call<{ id: string }[]>(hook + '/alerts', secret('ALERTS'), {
      version: '4',
      alerts: [{ ...alert, status }],
    })
  const incident = (await notify('firing'))[0]!
  const close = { type: 'release.close', evidence: 'Recovery and health verified in lab' } as const
  version = (await detail()).item.version
  await change('operator', close, 409)
  await command('operator', { type: 'incident.acknowledge', id: incident.id, version: 1 })
  await notify('resolved')
  await change('operator', close, 409)
  await command('operator', { type: 'incident.followUp', id: incident.id, version: 3 })
  await probe()
  await change('operator', close)
  const result = await detail()
  assert.equal(result.item.stage, 'done')
  assert.equal(result.item.releases.at(-1)?.observations?.[0]?.attempt, job.attempt)
  assert.ok(result.incidents[0]?.intake)
  assert.ok(result.hasEvidence)
  const archivePath = api + '/requirements/' + id + '/evidence'
  const { snapshot, sha256 } = deliveryEvidence.parse(await call(archivePath, member('viewer')))
  assert.equal(sha256, digest(JSON.stringify(snapshot)))
  assert.deepEqual(snapshot.sources.map((s) => s.source).sort(), [
    'cloudevents',
    'github',
    'gitlab',
    'jira',
  ])
  const finding = snapshot.findings?.[0]
  assert.equal(finding?.noteSha256, digest(findingNote))
  assert.equal(finding?.anchorSha256, digest('task:T-1'))
  assert.equal(finding?.submittedRevision, snapshot.decisions[0]?.revision)
  assert.deepEqual(
    finding?.events.map((e) => [e.actor, e.action, e.noteSha256]),
    [
      ['developer', 'reply', digest(findingReply)],
      ['reviewer', 'resolve', digest(findingProof)],
    ],
  )
  for (const content of [findingNote, findingReply, findingProof])
    assert.ok(!JSON.stringify(snapshot).includes(content))
  assert.equal(snapshot.builds[0]?.artifact, artifact)
  assert.equal(snapshot.releases[0]?.buildId, report.id)
  assert.equal(snapshot.releases.length, 2)
  assert.equal(snapshot.releases[0]?.promotion?.verification?.actor, 'operator')
  assert.equal(snapshot.releases[1]?.promotion?.from, snapshot.releases[0]?.id)
  assert.equal(snapshot.releases[1]?.buildId, report.id)
  assert.equal(snapshot.releases[1]?.attempts[0]?.receivedBy, 'pipeline')
  assert.deepEqual(
    snapshot.checks.map((c) => c.verdict),
    ['blocked', 'passed'],
  )
  assert.equal(snapshot.recoveries[0]?.id, incident.id)
  assert.equal(snapshot.closure.operator, 'operator')
  assert.equal(
    snapshot.clarifications?.[0]?.decisions[0]?.noteSha256,
    digest('Excluded archive data'),
  )
  assert.ok(!JSON.stringify(snapshot).includes('Include archived orders?'))
  assert.deepEqual(
    snapshot.observations.map((o) => o.attempt),
    [preview.id, job.attempt],
  )
  assert.deepEqual(snapshot.observations[1]?.business?.proof, { kind: 'text', status: 200 })
  assert.equal(snapshot.requirement.version, result.item.version)
  assert.ok(!JSON.stringify(snapshot).includes(tested.evidence))
  const next = await command('product', {
    type: 'requirement.create',
    items: [result.incidents[0].intake],
    value: {
      title: 'Avoid a repeated alert',
      description: 'Follow up on the recovered service',
      criteria: ['Updated recovery runbook'],
      priority: 1,
      owner: 'product',
    },
  })
  const forward = linkedRequirements.parse(
    await call(api + '/requirements/' + id + '/links', member('viewer')),
  )
  const backward = linkedRequirements.parse(
    await call(api + '/requirements/' + next.id + '/links', member('product')),
  )
  assert.equal(forward.items[0]?.id, next.id)
  assert.equal(backward.items[0]?.id, id)
  assert.equal(backward.items[0]?.subject, incident.id)
  assert.equal(deliveryEvidence.parse(await call(archivePath, member('viewer'))).sha256, sha256)
  console.info(
    '5/6  Verified recovery, fresh checks, linked follow-up and stable delivery evidence.',
  )
  const notices = await partnerService.completed()
  const audit = await call<Page<AuditEvent>>(api + '/queue?kind=audit&limit=100', member('viewer'))
  assert.ok(
    audit.items.some(
      (e) =>
        e.type === 'release.close' &&
        e.actor.id === 'operator' &&
        e.seq === snapshot.closure.sequence,
    ),
  )
  console.info(
    '6/6  Verified ' +
      notices +
      ' signed subscription events and ' +
      audit.total +
      ' audit entries.',
  )
  return { id, sha256 }
}
try {
  console.info(
    'VibeOne · loopback only. Simulated workload and pipeline. No customer credentials or model calls.',
  )
  const { id, sha256 } = await start()
  store.close()
  const reopened = new Store(db)
  try {
    assert.equal(reopened.get(project, 'requirement', id).stage, 'done')
    const saved = reopened.get(project, 'evidence', id)
    assert.equal(saved.sha256, sha256)
    assert.equal(digest(JSON.stringify(saved.snapshot)), sha256)
  } finally {
    reopened.close()
  }
  console.info('PASS · ' + id + ' and its frozen delivery evidence survived a database reopen.')
} finally {
  if (store.db.isOpen) store.close()
  await partnerService.close()
  rmSync(directory, { recursive: true, force: true })
}
