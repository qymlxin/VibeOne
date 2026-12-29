import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { scenario, sampleBrief } from './fixtures.ts'
import { quality, buildEvent } from './build-fixture.ts'
import { executeCommand } from '../apps/server/commands.ts'
import { acceptBuild, parseBuild } from '../apps/server/builds.ts'
import { validateAssignment } from '../apps/server/handoffs.ts'
import { acceptAlerts } from '../apps/server/incidents.ts'
import { Runs } from '../apps/server/runs.ts'
import { receiveVerified } from '../apps/server/return-address.ts'
import { detail } from '../apps/server/views.ts'
import { feedbackDesk, performFeedback } from '../apps/server/feedback.ts'

const ding = {
  appId: 'work',
  secret: 'DING_KEY',
  conversations: ['channel'],
  feedback: { conversations: ['channel'], robotCode: 'robot' },
}

function setup(t: TestContext) {
  const s = scenario(t, { quality, dingtalk: ding })
  const { ctx, store, id, read, project } = s
  const runs = new Runs(store)
  const post = (input: unknown) => executeCommand(ctx(), runs, randomUUID(), input)
  const receive = (externalId: string) =>
    store.atomic(() =>
      receiveVerified(store, project, {
        source: 'dingtalk',
        externalId,
        author: 'Test',
        origin: 'Group',
        text: 'Private request',
        chat: { group: true, address: 'channel', robotCode: 'robot' },
      }),
    )
  const ref = () => ({ id, version: read().version })
  const withdraw = () => {
    post({
      type: 'requirement.withdraw',
      ...ref(),
      reason: 'Revisit after review',
      iteration: null,
    })
    return read()
  }
  return { ...s, post, receive, withdraw, ref }
}

test('a direct ID cannot edit, queue, link or adopt a withdrawn requirement even with the latest revision', (t) => {
  const { id, store, ctx, member, advance, read, post, receive, withdraw, ref } = setup(t)
  advance('development')
  const source = receive('new')
  const plan = post({
    type: 'iteration.create',
    value: { name: 'Week', goal: 'Export', start: '2099-02-01', end: '2099-02-08' },
  })
  const frozen = withdraw()
  const at = ref()
  const events = store.history('ONE')
  for (const payload of [
    { type: 'task.move', ...at, taskId: 'T-1', status: 'doing' },
    { type: 'requirement.ask', ...at, question: 'Question' },
    { type: 'review.submit', ...at, evidence: 'PR' },
    {
      type: 'requirement.create',
      items: [],
      value: sampleBrief,
      follows: { ...at, reason: 'More work' },
    },
    {
      type: 'requirement.handover',
      assignments: [{ ...at, from: 'product' }],
      owner: 'admin',
      reason: 'New owner',
    },
    { type: 'comment.add', id, text: 'Hi' },
    { type: 'intake.link', ...at, items: [source.id] },
    { type: 'iteration.add', id: plan.id, version: plan.version, items: [at] },
    { type: 'run.queue', ...at, role: 'developer', engine: 'codex', taskId: 'T-1' },
    { type: 'run.sequence', ...at, track: 'implementation', engine: 'claude', taskId: 'T-1' },
    {
      type: 'release.plan',
      ...at,
      environment: 'stage',
      artifact: 'app:v3',
      fallback: 'app:v2',
      strategy: 'Go',
    },
  ])
    assert.throws(() => post(payload), /已撤回/, payload.type)
  assert.throws(
    () =>
      validateAssignment(member('developer'), read(), {
        revision: at.version,
        role: 'backend',
        taskId: 'T-1',
      }),
    /已撤回/,
  )
  const event = parseBuild(buildEvent(id, at.version), {
    'content-type': 'application/cloudevents+json',
  })
  assert.throws(() => acceptBuild(store, ctx().project, event), /已撤回/)
  assert.equal(store.count('ONE', 'build'), 0)
  assert.equal(store.count('ONE', 'run'), 0)
  assert.equal(store.count('ONE', 'intake', 'pending'), 1)
  assert.deepEqual(store.history('ONE'), events)
  post({ type: 'favorite.set', id, active: true })
  assert.deepEqual(read(), frozen)
})

test('previously verified source replay remains linked while even a reviewed message cannot be sent', async (t) => {
  const { id, ctx, store, post, receive, withdraw, ref } = setup(t)
  const initial = receive('origin')
  post({ type: 'intake.link', ...ref(), items: [initial.id] })
  const target = feedbackDesk(ctx(), id).targets[0]!
  const before = target.options.map((option) => ({
    action: 'send',
    topic: option.topic,
    source: target.source,
    review: option.review,
  }))
  const reply = await performFeedback(ctx(), id, before[1], async () => ({
    state: 'accepted',
    reference: 'confirmed',
  }))
  const oldEntry = store.get('ONE', 'intake', initial.id)
  withdraw()
  const events = store.history('ONE')
  assert.deepEqual(receive('origin'), { ...initial, duplicate: true })
  assert.deepEqual(store.get('ONE', 'intake', initial.id), oldEntry)
  assert.deepEqual(detail(ctx('viewer'), id).sources, [oldEntry])
  assert.deepEqual(feedbackDesk(ctx(), id), { targets: [], history: [reply] })
  let sent = 0
  await assert.rejects(
    performFeedback(ctx(), id, before[0], async () => {
      sent++
      return { state: 'accepted', reference: 'should not happen' }
    }),
    /已撤回/,
  )
  assert.equal(sent, 0)
  assert.equal(store.count('ONE', 'intake'), 1)
  assert.deepEqual(store.history('ONE'), events)
})

test('operational incidents remain actionable without creating a new link to withdrawn delivery', (t) => {
  const { id, store, project, post, withdraw, read } = setup(t)
  const incident = {
    type: 'incident.report',
    severity: 'warning',
    title: 'Failure',
    detail: 'Timeout',
  }
  const old = post({ ...incident, requirement: id })
  const separate = post(incident)
  const frozen = withdraw()
  assert.throws(() => post({ ...incident, requirement: id }), /已撤回/)
  assert.throws(
    () => post({ type: 'incident.link', id: separate.id, version: 1, requirement: id }),
    /已撤回/,
  )
  post({ type: 'incident.resolve', id: old.id, version: 1, resolution: 'Fixed' })
  assert.equal(store.get('ONE', 'incident', old.id).status, 'resolved')
  const alert = {
    fingerprint: 'a',
    status: 'firing',
    startsAt: '2026-12-01T00:00:00.000Z',
    labels: { vibeone_requirement: id, vibeone_resource: 'probe' },
  }
  const result = acceptAlerts(store, project, { alerts: [alert] })[0]!
  assert.equal(store.get('ONE', 'incident', result.id).requirement, undefined)
  assert.equal(store.get('ONE', 'incident', result.id).resource, 'probe')
  assert.deepEqual(read(), frozen)
})

test('in-flight and ambiguous replies block withdrawal and restoring invalidates old previews', async (t) => {
  const { ctx, id, withdraw, receive, ref, post } = setup(t)
  const source = receive('confirmed-authority')
  post({ type: 'intake.link', ...ref(), items: [source.id] })
  const target = feedbackDesk(ctx(), id).targets[0]!
  const [first, second] = target.options.map((option) => ({
    action: 'send',
    topic: option.topic,
    source: target.source,
    review: option.review,
  }))
  let count = 0
  const pending = performFeedback(ctx(), id, first, async () => {
    count++
    throw Error('No result')
  })
  assert.equal(detail(ctx(), id).withdrawalLock, 'feedback')
  assert.throws(withdraw, /反馈/)
  const receipt = await pending
  assert.equal(receipt.state, 'unknown')
  assert.throws(withdraw, /反馈/)
  await performFeedback(
    ctx(),
    id,
    {
      action: 'reconcile',
      id: receipt.id,
      version: receipt.version,
      resolution: 'missing',
      reference: 'Check-result',
    },
    async () => {
      count++
      throw Error('Unexpected send')
    },
  )
  assert.equal(detail(ctx(), id).withdrawalLock, undefined)
  withdraw()
  assert.equal(feedbackDesk(ctx(), id).targets.length, 0)
  post({ type: 'requirement.restore', ...ref(), reason: 'Approved' })
  assert.equal(feedbackDesk(ctx(), id).history[0]?.state, 'missing')
  await assert.rejects(
    performFeedback(ctx(), id, second, async () => {
      count++
      return { state: 'accepted', reference: 'Unexpected send' }
    }),
    /变化/,
  )
  assert.equal(count, 1)
})
