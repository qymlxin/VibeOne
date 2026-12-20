import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from '../apps/server/server.ts'
import { latestBuild, approvedArtifact, parseBuild, receiveBuild } from '../apps/server/builds.ts'
import { buildFinished } from '../packages/plugin-sdk/src/delivery.ts'
import { scenario, testKey } from './fixtures.ts'
import { artifact, buildEvent, quality } from './build-fixture.ts'
const merge = {
  provider: 'github',
  projectId: 811,
  projectUrl: 'https://github.com/Example/orders',
  branch: 'main',
  token: 'MERGE_LOOKUP',
} as const
const media = { 'content-type': 'application/cloudevents+json' }
function setup(t: TestContext) {
  const s = scenario(t, { quality: { ...quality, merge } })
  const { id, store, project, advance, read, change, config } = s
  advance('development')
  for (const task of read().tasks)
    change(
      { type: 'task.move', taskId: task.id, status: 'done', evidence: 'Patch reviewed' },
      'developer',
    )
  const repo = { id: merge.projectId, html_url: merge.projectUrl }
  const pr = {
    head: { repo },
    base: { repo, ref: 'main' },
    number: 27,
    title: '[' + id + '] Private change title',
    html_url: merge.projectUrl + '/pull/27',
    state: 'closed',
    merged: true,
    merged_at: '2026-10-15T14:18:22Z',
    merge_commit_sha: 'a'.repeat(40),
  }
  function event(eventId: string, number?: number) {
    const example = buildEvent(id, read().version, eventId)
    return buildFinished(example, artifact, {
      ...example.data.customData,
      checks: quality.required.map((name) => ({ name, status: 'passed' })),
      change: number,
    })
  }
  const send = (e: ReturnType<typeof event>, http: typeof fetch) =>
    receiveBuild(store, project, parseBuild(e, media), config, http)
  const submit = (build: string) =>
    change({ type: 'review.submit', build, evidence: 'reviewed' }, 'developer')
  return { ...s, pr, event, send, submit, latest: () => latestBuild(store, project, read()) }
}
test('the authenticated CI route verifies once, binds the exact result, hides credentials and stops release on destination drift', async (t) => {
  const { config, store, pr, latest, event, read, submit, project } = setup(t)
  let calls = 0
  const host = 'local.example.org'
  const app = await createServer({
    config,
    store,
    origin: 'https://' + host,
    mergeHttp: async () => {
      calls++
      return Response.json(pr)
    },
  })
  t.after(() => app.close())
  const post = (payload: object, key = 'QUALITY_KEY') =>
    app.inject({
      method: 'POST',
      url: '/api/hooks/ONE/builds',
      headers: { host, authorization: 'Bearer ' + testKey(key), ...media },
      payload,
    })
  assert.equal((await post(event('a', 27), 'MERGE_LOOKUP')).statusCode, 401)
  assert.equal((await post(event('none'))).json().status, 'incomplete')
  assert.equal(latest()?.merge?.state, 'missing')
  const bad = event('bad', 27)
  bad.data.customData.checks[0]!.status = 'failed'
  assert.equal((await post(bad)).json().status, 'failed')
  assert.equal(latest()?.merge?.state, 'skipped')
  assert.equal(calls, 0)
  const message = event('ok', 27)
  const accepted = await post(message)
  assert.equal(accepted.json().status, 'passed', accepted.body)
  assert.equal(latest()?.merge?.state, 'matched')
  assert.equal((await post(message)).json().duplicate, true)
  assert.equal((await post(event('ok', 30))).statusCode, 409)
  assert.equal(calls, 1)
  const ws = await app.inject({
    url: '/api/projects/ONE/workspace',
    headers: { host, authorization: 'Bearer ' + testKey('USER_VIEWER') },
  })
  assert.equal(ws.json().quality.merge.projectId, 811)
  assert.doesNotMatch(
    ws.body + JSON.stringify(latest()),
    /MERGE_LOOKUP|test-only-|Private change title/,
  )
  project.quality!.merge!.branch = 'different'
  assert.throws(() => submit(latest()!.id), /最新构建/)
  project.quality!.merge!.branch = 'main'
  submit(latest()!.id)
  assert.equal(read().build?.merge?.state, 'matched')
  assert.equal(approvedArtifact(project, read(), artifact), true)
  project.quality!.merge!.projectId++
  assert.equal(approvedArtifact(project, read(), artifact), false)
})
test('new reports supersede slow lookups and indeterminate replies require a fresh report', async (t) => {
  const { event, pr, latest, submit, send } = setup(t)
  let finish!: (r: Response) => void
  const waiting = new Promise<Response>((resolve) => {
    finish = resolve
  })
  const older = send(event('slow', 27), () => waiting)
  assert.equal(latest()?.merge?.state, 'checking')
  assert.throws(() => submit(latest()!.id), /最新构建/)
  const duplicate = await send(event('slow', 27), () => assert.fail())
  assert.equal(duplicate.duplicate, true)
  const newer = await send(event('newer', 27), async () => Response.json({ ...pr, merged: false }))
  assert.equal(newer.status, 'failed')
  finish(Response.json(pr))
  const result = await older
  assert.equal(result.status, 'passed')
  assert.equal(latest()?.id, newer.id)
  assert.throws(() => submit(result.id), /最新构建/)
  assert.equal(
    (
      await send(event('lost', 27), async () => {
        throw Error()
      })
    ).status,
    'incomplete',
  )
  assert.equal(latest()?.merge?.state, 'unavailable')
  assert.throws(() => submit(latest()!.id), /最新构建/)
  const ok = await send(event('after', 27), async () => Response.json(pr))
  submit(ok.id)
})
