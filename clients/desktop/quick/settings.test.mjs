import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rename, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { settingsSession } from './settings.mjs'

const key = 'sk-ant-' + 'api03-' + 'x'.repeat(30)
const defaultProject = { id: 'VO', name: '个人工作区' }
function controller(overrides = {}) {
  let active = null,
    count = 0
  const agents = {
    start: async ({ project, workspace, codex, claudeKey, writeScope }) => {
      active = {
        project,
        workspace,
        codex,
        claude: !!claudeKey,
        ...(writeScope ? { edit: true } : {}),
      }
      count++
    },
    status: () => active,
    stop: async () => {
      active = null
    },
  }
  const session = settingsSession({
    project: 'VO',
    data: '/data',
    resource: '/app',
    projects: async () => [defaultProject],
    detect: async () => ({ codex: false, claude: true, wrong: key }),
    empty: async () => '/data/quick-projects/VO',
    inspect: async () => 'ready',
    agents,
    ...overrides,
  })
  return { ...session, active: () => active, count: () => count }
}
test('only reviewed local projects can start a worker, optional keys cannot come from detection', async () => {
  const c = controller(),
    act = c.request
  assert.equal((await act('start', true)).reason, 'project')
  assert.deepEqual((await act('status')).value, {
    name: '个人工作区',
    current: true,
    detected: { codex: false, claude: true },
    active: null,
    folder: null,
  })
  assert.equal(c.count(), 0)
  for (const args of [[false, key], [false], ['other-project'], [true, key, '/path']])
    assert.equal((await act('start', ...args)).reason, 'invalid')
  assert.equal((await act('choose', '/path')).reason, 'invalid')
  assert.equal((await act('inspect')).value, 'ready')
  assert.equal((await act('start', false, 'invalid'.repeat(7))).reason, 'invalid')
  assert.deepEqual(await act('start', false, key), { ok: true, value: null })
  assert.deepEqual(c.active(), {
    project: 'VO',
    workspace: '/data/quick-projects/VO',
    codex: false,
    claude: true,
  })
  const state = await act('status')
  assert.deepEqual(state.value.active, { codex: false, claude: true })
  assert.ok(!JSON.stringify(state).includes(key))
  for (const method of ['install', 'remove', 'start', 'choose', 'reset'])
    assert.equal((await act(method)).reason, 'busy')
  assert.equal((await act('stop')).value.active, null)
  assert.ok((await act('start', true)).ok)
  await c.close()
  assert.equal(c.count(), 2)
  assert.equal((await act('stop')).reason, 'cancel')
})
test('picker accepts only a reviewed external directory and reset returns to the private project', async (t) => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'vo-pick-')))
  t.after(() => rm(base, { recursive: true, force: true }))
  const data = join(base, 'data'),
    safe = join(base, 'safe'),
    linked = join(base, 'link')
  await mkdir(data)
  await mkdir(safe)
  await symlink(safe, linked)
  let dir = safe
  const c = controller({ data, choose: async () => dir })
  for (dir of [base, data, linked, join(data, 'sub'), '/', 17])
    assert.equal((await c.request('choose')).reason, 'workspace')
  dir = safe
  assert.equal((await c.request('choose')).value, safe)
  dir = undefined
  assert.equal((await c.request('choose')).value, safe)
  await c.request('status')
  await c.request('start', true)
  assert.equal(c.active().workspace, safe)
  await c.request('stop')
  assert.equal((await c.request('reset')).value, null)
})
test('rename, an overlapping action and closing during launch cannot start hidden work', async () => {
  let name = 'Initial'
  const gate = Promise.withResolvers()
  const c = controller({ projects: async () => [{ id: 'VO', name }], empty: () => gate.promise })
  await c.request('status')
  name = 'Unreviewed'
  assert.equal((await c.request('start', true)).reason, 'project')
  await c.request('status')
  const opening = c.request('start', true)
  assert.equal((await c.request('start', true)).reason, 'busy')
  const closed = c.close()
  gate.resolve('/tmp/unreachable')
  assert.equal((await opening).reason, 'cancel')
  await closed
  assert.equal(c.count(), 0)
})
test('canceling an install keeps the optional row retryable and never exposes raw errors', async () => {
  let calls = 0
  const c = controller({
    inspect: async () => 'missing',
    install: ({ signal }) =>
      new Promise((resolve, reject) => {
        calls++
        if (calls === 1) signal.addEventListener('abort', () => reject(Error(key)))
        else if (calls === 2) reject(Error(key))
        else resolve()
      }),
  })
  assert.equal((await c.request('inspect')).value, 'missing')
  const pending = c.request('install')
  await c.request('cancel')
  assert.equal((await pending).reason, 'cancel')
  assert.deepEqual(await c.request('install'), { ok: false, reason: 'install' })
  assert.equal((await c.request('install')).value, 'ready')
})

async function approvedTree(t, overrides = {}) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'vo-consent-')))
  t.after(() => rm(base, { recursive: true, force: true }))
  const data = join(base, 'VibeOne-personal-v1')
  const workspace = join(base, 'project')
  await mkdir(data)
  await mkdir(join(workspace, '.git'), { recursive: true })
  const c = controller({ data, choose: async () => workspace, ...overrides })
  await c.request('status')
  return { c, act: c.request, data, workspace }
}

test('private launch requires exact native confirmation and never carries a previous authorization forward', async (t) => {
  const prompts = []
  let answer = false
  const { c, act, workspace } = await approvedTree(t, {
    confirmWrite: async (prompt) => {
      prompts.push(prompt)
      return answer
    },
  })
  await act('inspect')
  const write = () => act('start', true, key, true)
  assert.equal((await write()).reason, 'workspace')
  await act('choose')
  for (const args of [
    [true, key, { edit: true }],
    [true, key, 1],
    [true, key, true, 'extra'],
  ])
    assert.equal((await act('start', ...args)).reason, 'invalid')
  assert.deepEqual(prompts, [])
  for (answer of [false, undefined, { response: 1 }, 1, 'true']) {
    assert.equal((await write()).reason, 'declined')
    assert.equal(c.count(), 0)
  }
  const expected = {
    project: 'VO',
    name: defaultProject.name,
    workspace,
    codex: true,
    claude: true,
  }
  assert.deepEqual(prompts, Array(5).fill(expected))
  answer = true
  assert.ok((await write()).ok)
  assert.deepEqual((await act('status')).value.active, { codex: true, claude: true, edit: true })
  assert.equal(prompts.length, 6)
  await act('stop')
  assert.equal((await act('start', true, undefined, true)).reason, 'workspace')
  await act('choose')
  assert.ok((await act('start', true)).ok)
  assert.deepEqual((await act('status')).value.active, { codex: true, claude: false })
  assert.equal(prompts.length, 6)
  await act('stop')
  const other = await approvedTree(t)
  await other.act('choose')
  assert.equal((await other.act('start', true, undefined, true)).reason, 'declined')
})

test('permission is lost if the project, Git metadata or selected directory changes during review', async (t) => {
  for (const change of ['rename', 'archive', 'git', 'checkout', 'before']) {
    let projects = [defaultProject],
      count = 0
    const { c, act, workspace } = await approvedTree(t, {
      projects: async () => projects,
      confirmWrite: async () => {
        count++
        if (change === 'rename') projects = [{ ...defaultProject, name: 'other' }]
        if (change === 'archive') projects = []
        if (change === 'git') await replace(join(workspace, '.git'))
        if (change === 'checkout') {
          await replace(workspace)
          await mkdir(join(workspace, '.git'))
        }
        return true
      },
    })
    async function replace(path) {
      await rename(path, path + '-old')
      await mkdir(path)
    }
    await act('choose')
    if (change === 'before') await replace(join(workspace, '.git'))
    assert.equal(
      (await act('start', true, undefined, true)).reason,
      ['rename', 'archive'].includes(change) ? 'project' : 'workspace',
    )
    assert.equal(count, change === 'before' ? 0 : 1)
    assert.equal(c.count(), 0)
  }
})

test('closing the panel during the native prompt cancels even a subsequent approval', async (t) => {
  const waiting = Promise.withResolvers(),
    reply = Promise.withResolvers()
  const { c, act } = await approvedTree(t, {
    confirmWrite: async () => {
      waiting.resolve()
      return reply.promise
    },
  })
  await act('choose')
  const launch = act('start', true, undefined, true)
  await waiting.promise
  assert.equal((await act('choose')).reason, 'busy')
  const close = c.close()
  reply.resolve(true)
  assert.equal((await launch).reason, 'cancel')
  await close
  assert.equal(c.count(), 0)
})
