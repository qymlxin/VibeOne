import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { checkpoint, scenario, testKey, type WithoutRef } from './fixtures.ts'
import { artifact, quality, buildEvent } from './build-fixture.ts'
import { acceptBuild, parseBuild, latestBuild } from '../apps/server/builds.ts'
import { releaseCommand, Pipelines } from '../apps/server/releases.ts'
import { createServer } from '../apps/server/server.ts'
import { Runs } from '../apps/server/runs.ts'
import type { ReleaseCommand } from '../packages/contracts/commands.ts'
import { buildPasses, treeVerdict, type Permission } from '../packages/contracts/model.ts'
import { finish } from '../packages/contracts/runner.ts'
const media = { 'content-type': 'application/cloudevents+json' }
const plan = {
  type: 'release.plan',
  environment: 'stage',
  artifact,
  fallback: 'orders:v1',
  strategy: 'Canary',
} as const
const rework = { type: 'release.rework', reason: 'Fix dependency' } as const
const approve = { type: 'release.decide', outcome: 'approve', reason: 'Reviewed' } as const
const dispatch = { type: 'release.dispatch' } as const
function setup(t: TestContext, webhook = false) {
  const s = scenario(
    t,
    {
      quality,
      ...(webhook
        ? {
            environments: [
              {
                id: 'stage',
                name: 'Stage',
                delivery: 'webhook',
                url: 'https://invalid.example.org/',
                production: false,
                receiptKey: 'RECEIPT',
                signingKey: 'SIGNING',
                checks: ['probe'],
              },
            ],
          }
        : {}),
    },
    () => '2026-11-11T10:00:00.000Z',
  )
  const { id, store, project, read, advance, change, ctx } = s
  advance('development')
  const act = (c: WithoutRef<ReleaseCommand>, role: Permission = 'admin') =>
    store.atomic(() => releaseCommand(ctx(role), { ...c, id, version: read().version }))
  const complete = () => {
    for (const task of read().tasks)
      change(
        { type: 'task.move', taskId: task.id, status: 'done', evidence: 'PR #55' },
        'developer',
      )
  }
  const event = (key?: string) => buildEvent(id, read().version, key)
  const send = (data = event()) => acceptBuild(store, project, parseBuild(data, media))
  const submit = (build?: string) =>
    change({ type: 'review.submit', evidence: 'PR #55', build }, 'developer')
  function ready() {
    complete()
    const build = send()
    submit(build.id)
    advance('release')
    return build.id
  }
  return { ...s, act, complete, event, send, submit, ready }
}

test('structured and binary CDEvents authenticate independently, deduplicate and reject conflicting payloads', async (t) => {
  const { config, store, event, complete, id } = setup(t)
  const host = 'local.example.org'
  const app = await createServer({ config, store, origin: 'https://' + host })
  t.after(() => app.close())
  const post = (payload: object, headers: Record<string, string> = media, key = 'QUALITY_KEY') =>
    app.inject({
      method: 'POST',
      url: '/api/hooks/ONE/builds',
      headers: { host, authorization: 'Bearer ' + testKey(key), ...headers },
      payload,
    })
  const early = event()
  assert.equal((await post(early)).statusCode, 409)
  complete()
  assert.equal((await post(early)).statusCode, 409)
  const e = event()
  for (const key of ['USER_ADMIN', 'INTAKE_KEY', 'RUNNER_KEY'])
    assert.equal((await post(e, media, key)).statusCode, 401)
  const a = await post(e)
  assert.equal(a.statusCode, 200, a.body)
  assert.equal(a.json().status, 'passed')
  assert.equal(a.json().duplicate, false)
  const b = await post(e.data, {
    'content-type': 'application/json',
    'ce-specversion': '1.0',
    'ce-id': e.id,
    'ce-type': e.type,
    'ce-source': e.source,
    'ce-time': e.time,
    'ce-subject': e.subject,
  })
  assert.deepEqual(b.json(), { ...a.json(), duplicate: true })
  assert.equal((await post({ ...e, subject: 'changed' })).statusCode, 422)
  const bad = event()
  bad.data.customData.url = 'https://example.org/?token=secret'
  assert.equal((await post(bad)).statusCode, 400)
  bad.data.customData.url = 'https://ci.example.org/other'
  assert.equal((await post(bad)).statusCode, 409)
  bad.data.subject.content.artifactId = artifact.replace('orders', 'other')
  assert.equal((await post(bad)).statusCode, 403)
  bad.source = bad.data.context.source = 'urn:other'
  assert.equal((await post(bad)).statusCode, 403)
  assert.equal(store.count('ONE', 'build'), 1)
  const detail = await app.inject({
    url: '/api/projects/ONE/requirements/' + id,
    headers: { host, authorization: 'Bearer ' + testKey('USER_VIEWER') },
  })
  assert.equal(detail.json().build.id, a.json().id)
  const ws = await app.inject({
    url: '/api/projects/ONE/workspace',
    headers: { host, authorization: 'Bearer ' + testKey('USER_VIEWER') },
  })
  assert.deepEqual(ws.json().quality, {
    source: quality.source,
    package: quality.package,
    required: quality.required,
  })
  assert.equal(ws.body.includes(quality.key), false)
})
test('latest received report on the exact revision wins, and rejected reviews retain old evidence', (t) => {
  const { store, project, read, change, complete, event, send, submit } = setup(t)
  complete()
  assert.throws(() => submit(), /最新构建/)
  const pass = send()
  const e = event('failed')
  e.data.customData.checks[0]!.status = 'failed'
  assert.equal(send(e).status, 'failed')
  assert.throws(() => submit(pass.id), /最新构建/)
  const partial = event('partial')
  partial.data.customData.checks.pop()
  const report = send(partial)
  assert.equal(report.status, 'incomplete')
  assert.throws(() => submit(report.id), /最新构建/)
  const dup = event('dup')
  dup.data.customData.checks[0]!.name = 'integration'
  assert.throws(() => send(dup), /重复/)
  const pass2 = send(event('retry'))
  assert.throws(() => submit(pass.id), /最新构建/)
  submit(pass2.id)
  assert.equal(read().build!.id, pass2.id)
  assert.throws(() => send(event('after')), /送审/)
  change(
    { type: 'review.decide', outcome: 'return', reason: '修复', reopened: ['T-1'] },
    'reviewer',
  )
  assert.equal(read().build, undefined)
  assert.equal(read().decisions.at(-1)!.build?.id, pass2.id)
  assert.equal(latestBuild(store, project, read()), undefined)
  complete()
  assert.throws(() => submit(pass2.id), /最新构建/)
})
test('CI results cannot cross a running agent assignment', (t) => {
  const { store, ctx, project, id, read, complete, send } = setup(t)
  complete()
  const queue = new Runs(store)
  queue.claim(project, 'worker', ['codex'])
  store.atomic(() =>
    queue.command(ctx(), {
      type: 'run.queue',
      id,
      version: read().version,
      engine: 'codex',
      role: 'reviewer',
    }),
  )
  assert.throws(() => send(), /AI 执行/)
})
test('reviewed artifact survives approval, pre-dispatch rework keeps historical evidence', (t) => {
  const { act, ready, read, project } = setup(t)
  const id = ready()
  assert.throws(() => act({ ...plan, artifact: 'other' }), /已送审/)
  act(plan)
  assert.equal(read().releases.at(-1)?.build?.id, id)
  project.quality!.required.push('more')
  assert.throws(() => act(approve), /构建策略/)
  project.quality!.required.pop()
  act(approve, 'reviewer')
  assert.throws(() => act(rework, 'developer'), /权限/)
  project.quality = undefined
  assert.throws(() => act(dispatch), /构建策略/)
  act(rework, 'reviewer')
  const item = read()
  assert.equal(item.stage, 'development')
  assert.equal(item.build, undefined)
  assert.equal(item.releases.at(-1)?.state, 'rejected')
  assert.equal(item.decisions.at(-1)?.build?.id, id)
  assert.ok(item.tasks.every((task) => task.status === 'todo' && !task.evidence))
})
test('once dispatched only a confirmed rollback can reopen work and invalidate the build', (t) => {
  const { act, ready, read } = setup(t)
  const id = ready()
  act(plan)
  act(approve)
  act(dispatch)
  const confirm = () =>
    act({
      type: 'release.receipt',
      attempt: read().releases.at(-1)!.attempts.at(-1)!.id,
      success: true,
      evidence: 'Verified',
    })
  assert.throws(() => act(rework), /下发前/)
  confirm()
  assert.throws(() => act(rework), /下发前/)
  act({ type: 'release.rollback', reason: 'error' })
  act(approve)
  act(dispatch)
  confirm()
  assert.equal(read().stage, 'development')
  assert.equal(read().build, undefined)
  assert.equal(read().releases.at(-1)?.build?.id, id)
})
test('policy drift holds a queued deployment without contacting the target', async (t) => {
  const { act, ready, read, project, config, store } = setup(t, true)
  ready()
  act(plan)
  act(approve)
  act(dispatch)
  project.quality!.package = 'changed'
  await new Pipelines(config, store).drain()
  const attempt = read().releases.at(-1)!.attempts[0]!
  assert.equal(attempt.state, 'uncertain')
  assert.equal(attempt.dispatchedAt, undefined)
})

function strictSetup(t: TestContext) {
  const s = setup(t)
  const { store, ctx, project, read, id, event, send } = s
  project.quality!.requireRunnerTree = true
  const runs = new Runs(store)
  const claim = () => runs.claim(project, 'worker', ['codex'])
  claim()
  function execute(
    result: 'cancelled' | 'failed' | 'success' | 'reviewer' | 'unchanged' = 'success',
    tree = checkpoint.tree,
  ) {
    const base = { id, version: read().version, engine: 'codex', type: 'run.queue' } as const
    const run = store.atomic(() =>
      runs.command(
        ctx(),
        result === 'reviewer'
          ? { ...base, role: 'reviewer' }
          : { ...base, role: 'backend', taskId: 'T-1' },
      ),
    )
    if (result === 'cancelled') {
      store.atomic(() => runs.command(ctx(), { type: 'run.cancel', id: run.id }))
      return run.id
    }
    const job = claim()!
    assert.equal(job.id, run.id)
    const output =
      result === 'failed'
        ? { status: 'failed', error: 'sdk_error' }
        : {
            status: 'succeeded',
            result: {
              summary: 'Reviewed by a human separately',
              checkpoint: { ...checkpoint, tree, files: result === 'unchanged' ? 0 : 1 },
            },
          }
    runs.finish(
      project,
      finish.parse({ id: job.id, lease: job.lease, steps: [], completion: output }),
    )
    return run.id
  }
  function report(name: string, tree = checkpoint.tree, fail = false) {
    const data = event(name)
    Object.assign(data.data.customData, { tree })
    if (fail) data.data.customData.checks[0]!.status = 'failed'
    return send(data)
  }
  const latest = () => latestBuild(store, project, read())
  return { ...s, execute, report, latest }
}
test('opted-in CI must match the latest editing role regardless of newer reads and unstarted jobs', (t) => {
  const {
    execute,
    complete,
    send,
    event,
    submit,
    report,
    latest,
    read,
    advance,
    act,
    project,
    store,
  } = strictSetup(t)
  execute('success', 'c'.repeat(40))
  const run = execute()
  execute('reviewer', 'c'.repeat(40))
  execute('cancelled')
  complete()
  const missing = send(event('without-root'))
  assert.equal(missing.status, 'incomplete')
  assert.equal(treeVerdict(latest()), 'missing')
  assert.throws(() => submit(missing.id), /最新构建/)
  assert.equal(report('bad-tests', checkpoint.tree, true).status, 'failed')
  assert.equal(treeVerdict(latest()), 'matched')
  const ok = report('build-ok')
  assert.equal(ok.status, 'passed')
  assert.deepEqual(latest()?.treeCheck, { run, expected: checkpoint.tree })
  const wrong = report('changed', 'c'.repeat(40))
  assert.equal(wrong.status, 'failed')
  assert.equal(treeVerdict(latest()), 'different')
  assert.ok(report('build-ok').duplicate)
  assert.throws(() => submit(ok.id), /最新构建/)
  assert.throws(() => report('changed'), /事件编号/)
  const verified = report('rebuild-ok')
  assert.equal(verified.status, 'passed')
  assert.equal(buildPasses(project.quality, latest()), true)
  const changed = store.get(project.id, 'run', run)
  store.atomic(() => store.save(project.id, 'run', { ...changed, status: 'interrupted' }))
  assert.throws(() => submit(verified.id), /检查点已变化/)
  store.atomic(() =>
    store.save(project.id, 'run', { ...store.get(project.id, 'run', run), status: 'succeeded' }),
  )
  submit(verified.id)
  advance('release')
  act(plan)
  assert.equal(read().releases.at(-1)?.build?.treeCheck?.run, run)
  assert.equal(read().build?.tree, checkpoint.tree)
})
test('an unavailable or failed latest writer never borrows an old or foreign checkpoint', (t) => {
  for (const mode of ['absent', 'failed', 'unchanged', 'other'] as const) {
    const { execute, complete, report, latest, submit, store } = strictSetup(t)
    if (mode !== 'absent') {
      const good = execute()
      if (mode === 'other') {
        const original = store.get('ONE', 'run', good)
        store.atomic(() => store.save('ONE', 'run', { ...original, requirement: 'ONE-45' }))
        store.atomic(() => store.insert('TWO', 'run', original))
      } else execute(mode)
    }
    complete()
    const reply = report('not-ready')
    assert.equal(reply.status, 'incomplete')
    assert.equal(treeVerdict(latest()), 'noCheckpoint')
    assert.throws(() => submit(reply.id), /最新构建/)
  }
})
test('requiring a runner snapshot later cannot elevate an ordinary CI report', (t) => {
  const { complete, submit, project, event, send, read, act, advance } = setup(t)
  complete()
  const old = event('ordinary')
  Object.assign(old.data.customData, { tree: checkpoint.tree })
  const id = send(old).id
  project.quality!.requireRunnerTree = true
  assert.throws(() => submit(id), /最新构建/)
  project.quality!.requireRunnerTree = false
  submit(id)
  advance('release')
  assert(!read().build?.treeCheck)
  project.quality!.requireRunnerTree = true
  assert.throws(() => act(plan), /构建策略/)
})
