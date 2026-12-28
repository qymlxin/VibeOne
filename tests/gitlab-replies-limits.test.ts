import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { loadConfig } from '../apps/server/config.ts'
import { gitlab } from '../apps/server/gitlab.ts'
import { gitlabNote } from '../apps/server/gitlab-note.ts'
import { gitlabReplies } from '../apps/server/gitlab-replies.ts'
import { receiveVerified } from '../apps/server/return-address.ts'
import { fixture, settings } from './fixtures.ts'
import { labEvents, labKey, labLink, labProof, signedLab } from './gitlab-replies-fixture.ts'

function setup(t: TestContext) {
  const { store } = fixture(t)
  const base = settings()
  const config = loadConfig(
    {
      users: base.users,
      projects: Array.from({ length: 5 }, (_, i) => ({
        id: 'LAB' + i,
        name: 'GitLab ' + i,
        members: base.projects[0]!.members,
        gitlab: {
          ...labLink,
          secret: 'LAB_SIGN_' + i,
          feedback: { token: 'LAB_WRITE_' + i },
          replies: { ...labLink.replies, token: 'LAB_VERIFY_' + i },
        },
      })),
    },
    labKey,
  )
  const { note, original } = labEvents()
  const proof = labProof(note)
  const candidates = config.projects.map((project) => {
    const token = config.secret(project.gitlab!.secret)
    const issue = signedLab(original, 'Issue Hook', token)
    const ticket = gitlab(Buffer.from(issue.payload), issue.headers, project.gitlab!, token)!
    const source = store.atomic(() => receiveVerified(store, project, ticket))
    const delivery = signedLab(note, 'Note Hook', token)
    const candidate = gitlabNote(
      Buffer.from(delivery.payload),
      delivery.headers,
      project.gitlab!,
      token,
    )!
    return { source, candidate }
  })
  let time = 0
  let calls = 0
  const block = { wait: Promise.resolve(), fail: false }
  const read = gitlabReplies(
    config,
    store,
    async (_url, init) => {
      calls++
      const id = JSON.parse(String(init?.body)).variables.note
      await block.wait
      if (block.fail) throw Error('No access')
      return Response.json({ data: { ...proof, note: { ...proof.note, id } } })
    },
    () => time,
  )
  const run = (id: number, project = 0, text = 'First receipt') =>
    read(config.projects[project]!, {
      ...candidates[project]!.candidate,
      externalId: String(id),
      text,
    })
  const pause = () => {
    let unblock!: () => void
    block.wait = new Promise<void>((resolve) => {
      unblock = resolve
    })
    return unblock
  }
  return {
    store,
    run,
    pause,
    block,
    candidates,
    projects: config.projects,
    calls: () => calls,
    advance: (ms: number) => {
      time += ms
    },
  }
}

test('overlapping deliveries wait for one check and never attach another text to its result', async (t) => {
  const { store, run, pause, calls } = setup(t)
  const release = pause()
  const first = run(900)
  const second = run(900, 0, 'Second body')
  const others = Array.from({ length: 7 }, () => run(900))
  await assert.rejects(run(900), { statusCode: 429 })
  assert.equal(calls(), 1)
  assert.equal(store.count('LAB0', 'sourceReply'), 0)
  release()
  const saved = await first
  assert.equal(saved?.duplicate, false)
  assert.deepEqual(await second, { id: saved!.id, duplicate: true })
  assert.ok((await Promise.all(others)).every((row) => row?.duplicate === true))
  assert.equal(store.get('LAB0', 'sourceReply', saved!.id).text, 'First receipt')
  assert.equal(store.history('LAB0').filter((event) => event.type === 'reply.received').length, 1)
  assert.equal(calls(), 1)
})

test('the verifier limits both per-project and server-wide parallel requests, then releases capacity', async (t) => {
  const { run, pause, calls } = setup(t)
  const release = pause()
  const active = [0, 1, 2, 3].map((i) => run(100 + i))
  await assert.rejects(run(104), { statusCode: 429 })
  for (let p = 1; p < 4; p++) for (let id = 100; id < 104; id++) active.push(run(id, p))
  await assert.rejects(run(100, 4), { statusCode: 429 })
  assert.equal(calls(), 16)
  release()
  assert.ok((await Promise.all(active)).every((row) => row?.duplicate === false))
  assert.equal((await run(100, 4))?.duplicate, false)
})

test('a rolling limit counts failures while leaving duplicates and another project available', async (t) => {
  const { run, calls, advance, block } = setup(t)
  const saved = await run(800)
  advance(10)
  block.fail = true
  for (let i = 0; i < 59; i++) await assert.rejects(run(801), { statusCode: 503 })
  block.fail = false
  await assert.rejects(run(801), { statusCode: 429 })
  assert.deepEqual(await run(800), { id: saved!.id, duplicate: true })
  assert.equal(calls(), 60)
  assert.equal((await run(801, 1))?.duplicate, false)
  advance(59_989)
  await assert.rejects(run(801), { statusCode: 429 })
  advance(1)
  assert.equal((await run(801))?.duplicate, false)
  await assert.rejects(run(802), { statusCode: 429 })
  advance(10)
  assert.equal((await run(802))?.duplicate, false)
})

test('revoked scope and dismissal during a provider read cannot admit stale evidence', async (t) => {
  const { store, projects, candidates, run, pause } = setup(t)
  const release = pause()
  const revoked = run(77)
  const dismissed = run(78, 1)
  projects[0]!.gitlab!.replies!.readerId = 62
  const source = store.get('LAB1', 'intake', candidates[1]!.source.id)
  store.atomic(() => store.save('LAB1', 'intake', { ...source, state: 'dismissed' }))
  release()
  assert.equal(await revoked, undefined)
  assert.equal(await dismissed, undefined)
  assert.equal(store.count('LAB0', 'sourceReply'), 0)
  assert.equal(store.count('LAB1', 'sourceReply'), 0)
})
