import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { executeCommand } from '../apps/server/commands.ts'
import { clarificationContext } from '../apps/server/clarifications.ts'
import { readEvidence } from '../apps/server/evidence.ts'
import { Probes } from '../apps/server/probes.ts'
import { receiveReply } from '../apps/server/reply-thread.ts'
import { receiveVerified } from '../apps/server/return-address.ts'
import { Runs } from '../apps/server/runs.ts'
import { loopback, sampleBrief, scenario } from './fixtures.ts'
import { commentCreated, githubLink, replyFixture } from './replies-fixture.ts'

async function linked(t: TestContext) {
  const data = await replyFixture(t)
  const { store, original, reply, ctx } = data
  const runs = new Runs(store)
  const apply = (command: unknown, key: string = randomUUID()) =>
    executeCommand(ctx, runs, key, command)
  const source = (await original()).json()
  const evidence = { id: (await reply()).json().id as string, version: 1 }
  const draft = {
    type: 'requirement.create',
    value: sampleBrief,
    items: [source.id],
    questions: ['When is a refund recognized?'],
  }
  const { id } = apply(draft)
  const read = () => store.get('ONE', 'requirement', id)
  const current = () => store.get('ONE', 'sourceReply', evidence.id)
  const command = {
    type: 'requirement.answer',
    id,
    version: read().version,
    questionId: 'Q-1',
    outcome: 'answered',
    note: 'Use the settled date.',
    reply: evidence,
  }
  return { ...data, id, draft, read, current, evidence, command, apply, runs }
}

test('only a product decision consumes an unresolved question and a specific pending reply once', async (t) => {
  const { read, current, command, apply, runs, ctx, store, config, reply, outbound } =
    await linked(t)
  const before = read()
  const wrong = apply({
    type: 'requirement.create',
    items: [],
    value: sampleBrief,
    questions: ['Other question'],
  })
  assert.throws(() => apply({ ...command, id: wrong.id, version: wrong.version }), {
    statusCode: 409,
  })
  assert.throws(() => apply({ ...command, questionId: 'Q-8' }))
  assert.throws(() => apply({ ...command, version: 5 }), { statusCode: 409 })
  assert.throws(() => apply({ ...command, reply: { ...command.reply, version: 2 } }), {
    statusCode: 409,
  })
  assert.throws(() => apply({ ...command, note: '  ' }))
  assert.throws(() => apply({ ...command, reply: { ...command.reply, text: 'forged' } }))
  assert.throws(
    () => executeCommand({ ...ctx, project: config.projects[1]! }, runs, randomUUID(), command),
    { statusCode: 404 },
  )
  const roles = ctx.member.roles
  ctx.member.roles = ['developer']
  assert.throws(() => apply(command), { statusCode: 403 })
  ctx.member.roles = roles
  assert.deepEqual(read(), before)
  assert.equal(current().status, 'pending')
  const key = randomUUID()
  const saved = apply(command, key)
  assert.deepEqual(apply(command, key), saved)
  assert.equal(current().decision?.outcome, 'answered')
  assert.equal(current().decision?.by, 'product')
  const proof = read().clarifications?.[0]?.decisions[0]?.reply
  assert.equal(proof?.id, command.reply.id)
  assert.match(proof!.sha256, /^[a-f0-9]{64}$/)
  assert.doesNotMatch(
    JSON.stringify([
      read(),
      store.history('ONE'),
      store.list('ONE', 'delivery'),
      clarificationContext(read().clarifications),
    ]),
    /Private reply|support-person/,
  )
  assert.deepEqual(clarificationContext(read().clarifications).items?.[0], {
    question: 'When is a refund recognized?',
    status: 'answered',
    note: command.note,
  })
  ctx.member.roles = ['viewer']
  assert.throws(() => apply(command, key), { statusCode: 403 })
  ctx.member.roles = roles
  assert.equal((await reply()).json().duplicate, true)
  assert.equal(current().status, 'reviewed')
  const reopen = { ...command, version: read().version, outcome: 'reopened', note: 'Check again' }
  assert.throws(() => apply(reopen))
  apply({ ...reopen, reply: undefined })
  assert.throws(() => apply({ ...command, version: read().version }), { statusCode: 409 })
  assert.deepEqual(read().clarifications?.[0]?.decisions[0]?.reply, proof)
  assert.equal(store.count('ONE', 'run'), 0)
  assert.equal(outbound(), 0)
})

test('authorization drift, an active run and a later database failure leave the reply pending', async (t) => {
  const { store, command, apply, project, current, read, runs } = await linked(t)
  project.github!.replies!.authors = [101]
  assert.throws(() => apply(command), { statusCode: 409 })
  project.github!.replies!.authors = [100]
  project.github!.replies!.repositoryId++
  assert.throws(() => apply(command), { statusCode: 409 })
  project.github!.replies!.repositoryId--
  store.db.exec(`CREATE TRIGGER test_failure BEFORE UPDATE ON records
    WHEN NEW.kind='requirement' BEGIN SELECT raise(ABORT,'late failure'); END`)
  assert.throws(() => apply(command), /late failure/)
  assert.equal(current().status, 'pending')
  assert.equal(read().clarifications?.[0]?.decisions.length, 0)
  assert.equal(
    store.history('ONE').some((e) => e.type === 'reply.answered'),
    false,
  )
  store.db.exec('DROP TRIGGER test_failure')
  assert.equal(runs.claim(project, 'local', ['codex']), null)
  apply({
    type: 'run.queue',
    id: command.id,
    version: read().version,
    role: 'analyst',
    engine: 'codex',
  })
  assert.throws(() => apply({ ...command, version: read().version }), { statusCode: 409 })
  assert.equal(current().status, 'pending')
})

test('withdrawn work cannot adopt a reply or start a follow-up, but a reasoned dismissal remains possible', async (t) => {
  const { store, apply, current, command, read, evidence, reply } = await linked(t)
  store.atomic(() =>
    store.save('ONE', 'requirement', Object.assign(read(), { status: 'withdrawn' })),
  )
  const before = read()
  const history = store.history('ONE', { requirement: command.id })
  const fresh = (await reply(145)).json()
  assert.equal(store.get('ONE', 'sourceReply', fresh.id).status, 'pending')
  assert.deepEqual(read(), before)
  assert.deepEqual(store.history('ONE', { requirement: command.id }), history)
  assert.equal(store.history('ONE')[0]?.type, 'reply.received')
  assert.equal(store.history('ONE')[0]?.requirement, undefined)
  assert.throws(() => apply({ ...command, version: read().version }))
  const stopped = read()
  stopped.stage = 'design'
  store.atomic(() => store.save('ONE', 'requirement', stopped))
  assert.throws(() =>
    apply({
      type: 'requirement.create',
      value: sampleBrief,
      items: [],
      follows: { id: command.id, version: read().version, reason: 'new scope', reply: evidence },
    }),
  )
  const dismiss = { type: 'intake.dismissReply', ...evidence, reason: 'Superseded' }
  assert.throws(() => apply({ ...dismiss, reason: ' ' }))
  apply(dismiss)
  assert.equal(current().decision?.outcome, 'dismissed')
  assert.throws(() => apply(dismiss), { statusCode: 409 })
})

test('signed-source evidence freezes as a digest and later replies only open separate follow-up work', async (t) => {
  const url = await loopback(t, (_req, res) => res.writeHead(200).end())
  let now = Date.parse('2026-12-09T13:00:00Z')
  const { ctx, store, project, config, id, read, advance } = scenario(
    t,
    {
      github: githubLink,
      resources: [
        { id: 'probe', type: 'http', url, environment: 'stage', owner: 'operator', name: 'Test' },
      ],
    },
    () => new Date(now).toISOString(),
  )
  const runs = new Runs(store)
  const submit = (command: unknown) => executeCommand(ctx(), runs, randomUUID(), command)
  const ref = () => ({ id, version: read().version })
  const source = store.atomic(() =>
    receiveVerified(store, project, {
      source: 'github',
      externalId: 'org/repo#28',
      text: 'Request',
      origin: 'org/repo #28',
      author: 'lead',
      ticket: { number: '28', objectId: '4332', repositoryId: 455 },
      url: 'https://github.com/org/repo/issues/28',
    }),
  )
  submit({ type: 'intake.link', ...ref(), items: [source.id] })
  submit({ type: 'requirement.ask', ...ref(), question: 'Which month?' })
  const inbound = (externalId: string) =>
    store.atomic(() =>
      receiveReply(store, project, {
        provider: 'github',
        originId: 'org/repo#28',
        objectId: '4332',
        repositoryId: 455,
        externalId,
        authorId: '100',
        author: 'support-person',
        text: commentCreated.comment.body,
        postedAt: new Date().toISOString(),
      }),
    )!
  const answer = {
    type: 'requirement.answer',
    ...ref(),
    questionId: 'Q-1',
    outcome: 'excluded',
    note: 'No monthly grouping',
    reply: { id: inbound('123').id, version: 1 },
  }
  submit(answer)
  advance('release')
  submit({
    type: 'release.plan',
    ...ref(),
    environment: 'stage',
    artifact: 'orders:v2',
    fallback: 'orders:v1',
    strategy: 'manual',
  })
  submit({ type: 'release.decide', ...ref(), outcome: 'approve', reason: 'verified' })
  submit({ type: 'release.dispatch', ...ref() })
  submit({
    type: 'release.receipt',
    ...ref(),
    attempt: read().releases[0]!.attempts[0]!.id,
    success: true,
    evidence: 'receipt',
  })
  now += 3000
  await new Probes().run(ctx('operator'), config, 'probe')
  submit({ type: 'release.close', ...ref(), evidence: 'closure' })
  const before = read()
  const frozen = readEvidence(ctx(), id)
  assert.equal(before.stage, 'done')
  assert.equal(
    frozen.snapshot.clarifications?.[0]?.decisions[0]?.replySha256,
    before.clarifications?.[0]?.decisions[0]?.reply?.sha256,
  )
  assert.doesNotMatch(JSON.stringify(frozen), /support-person|Private reply|No monthly grouping/)
  const reply = { id: inbound('124').id, version: 1 }
  assert.throws(() => submit({ ...answer, ...ref(), reply }))
  const follow = {
    type: 'requirement.create',
    items: [],
    value: sampleBrief,
    follows: { ...ref(), reply, reason: 'New monthly scope' },
  }
  assert.throws(() => submit({ ...follow, questions: ['a', 'a'] }))
  assert.equal(store.get('ONE', 'sourceReply', reply.id).status, 'pending')
  const created = submit(follow)
  assert.deepEqual(read(), before)
  assert.deepEqual(readEvidence(ctx(), id), frozen)
  const next = store.get('ONE', 'requirement', created.id)
  assert.equal(next.stage, 'definition')
  assert.equal(next.follows?.reply?.id, reply.id)
  assert.equal(store.get('ONE', 'sourceReply', reply.id).decision?.requirement, created.id)
  assert.throws(() => submit(follow), { statusCode: 409 })
})
