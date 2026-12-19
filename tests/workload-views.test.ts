import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { workloadFixture } from './workload-fixture.ts'
import { sampleBrief, testKey } from './fixtures.ts'
import { workloadPageSize } from '../packages/contracts/workload.ts'
import { maxIterationScope } from '../packages/contracts/iteration-limits.ts'
import { iterationReport } from '../packages/contracts/iterations.ts'
import { createServer } from '../apps/server/server.ts'
import { workloadQuery, workloadPage } from '../apps/server/workload-views.ts'
import { iterationDetails } from '../apps/server/iteration-views.ts'
import { Store } from '../apps/server/store.ts'
import { executeCommand } from '../apps/server/commands.ts'
import { Runs } from '../apps/server/runs.ts'

function desk(t: TestContext) {
  const app = workloadFixture(t)
  const get = (input: unknown) =>
    workloadPage(app.ctx('viewer'), app.plan.id, workloadQuery.parse(input))
  const members = (scope = 'assigned', q = '', offset = 0) => {
    const page = get({ view: 'members', scope, q, offset })
    assert.equal(page.view, 'members')
    return page
  }
  const tasks = (scope = 'all', owner?: string, q = '', offset = 0) => {
    const page = get({ view: 'tasks', scope, owner, q, offset })
    assert.equal(page.view, 'tasks')
    return page
  }
  return { ...app, members, tasks }
}

test('an open plan can include eligible people in advance and prioritizes overages and handover', (t) => {
  const { members, tasks, capacity, post, advance, change, member, project } = desk(t)
  assert.deepEqual(members().items, [])
  assert.deepEqual(
    members('all').items.map((m) => m.id),
    ['admin', 'developer', 'operator', 'reviewer'],
  )
  assert.equal(tasks().total, 0)
  assert.equal(tasks('unsplit').total, 1)
  post(capacity('operator', 0))
  assert.equal(members().items[0]?.limit, 0)
  assert.equal(members('over').total, 0)
  advance('development')
  change({ type: 'task.reassign', taskId: 'T-1', owner: 'admin', reason: 'Help' }, 'product')
  post(capacity('developer', 0))
  assert.deepEqual(
    members().items.map((m) => m.id),
    ['developer', 'admin', 'operator'],
  )
  assert.equal(members('over').total, 1)
  assert.equal(tasks('ready', 'developer').total, 0)
  assert.equal(tasks('ready', 'admin').total, 1)
  assert.equal(tasks('waiting', 'developer').items[0]?.task?.firstPending, 'T-1')
  member('admin').roles = ['viewer']
  member('developer').name = 'Y. Chen'
  assert.equal(members('assigned', '  y. ChEn ').items[0]?.id, 'developer')
  assert.equal(members('handover').items[0]?.id, 'admin')
  assert.equal(members('all').items.find((m) => m.id === 'admin')?.eligible, false)
  assert.equal(tasks('handover').items[0]?.task?.state, 'held')
  assert.equal(tasks('held').items[0]?.task?.handover, true)
  assert.equal(tasks('all', 'unrelated').total, 0)
  project.members = project.members.filter((m) => m.id !== 'operator')
  assert.equal(members('assigned', 'OPERATOR').items[0]?.eligible, false)
  post(capacity('operator', null))
  assert.equal(members('assigned', 'operator').total, 0)
  for (let i = 0; i < workloadPageSize; i++)
    project.members.push({ id: 'test_' + i, name: 'Tester', roles: ['developer'] })
  const first = members('all')
  const last = members('all', '', workloadPageSize)
  assert.equal(first.total, workloadPageSize + 3)
  assert.equal(first.items.length, workloadPageSize)
  assert.equal(last.items.length, 3)
  assert.equal(new Set([...first.items, ...last.items].map((m) => m.id)).size, first.total)
})

test('exact task identity and literal searches work across repeated task numbers and unsplit work', (t) => {
  const { id, store, plan, post, current, report, read, advance, tasks, change, ref } = desk(t)
  advance('development')
  const other = store.atomic(() =>
    store.insert('ONE', 'requirement', { ...read(), title: 'North_% Sales' }, 'ONE-33'),
  )
  const added = post({
    type: 'requirement.create',
    value: { ...sampleBrief, title: 'Unplanned' },
    items: [],
  })
  const more = post({
    type: 'iteration.add',
    id: plan.id,
    version: current().version,
    items: [
      { id: other.id, version: other.version },
      { id: added.id, version: added.version },
    ],
  })
  const all = tasks()
  assert.equal(all.stamp, report().workload?.stamp)
  assert.equal(all.total, 4)
  assert.equal(tasks('unsplit', undefined, 'PLANNED').items[0]?.requirement, added.id)
  assert.deepEqual(
    tasks('ready', undefined, 'T-1').items.map((m) => m.requirement),
    [id, other.id],
  )
  assert.deepEqual(
    tasks('all', 'developer', '%').items.map((m) => m.requirement),
    [other.id, other.id],
  )
  assert.equal(tasks('all', undefined, 'one-33').total, 2)
  assert.equal(tasks('all', 'developer', '导出接口').total, 2)
  assert.equal(tasks('all', undefined, '', 4).items.length, 0)
  change({ type: 'task.move', taskId: 'T-1', status: 'doing' }, 'developer')
  assert.equal(tasks('doing').items[0]?.requirement, id)
  assert.equal(tasks('ready').items[0]?.requirement, other.id)
  post({ type: 'requirement.withdraw', ...ref(), iteration: more, reason: 'Duplicate' })
  assert.equal(tasks('doing').total, 0)
  assert.deepEqual(
    tasks().items.map((r) => r.requirement),
    [other.id, other.id],
  )
})

test('archived pages retain names, titles, stages and limits without consulting current work', (t) => {
  const {
    id,
    plan,
    tasks,
    members,
    advance,
    capacity,
    post,
    close,
    store,
    member,
    read,
    current,
    ctx,
  } = desk(t)
  advance('development')
  post(capacity('developer', 1))
  member('developer').name = 'Before'
  const expected = [tasks(), members(), members('over')]
  post(close())
  member('developer').name = 'Now'
  member('developer').roles = ['viewer']
  store.atomic(() =>
    store.save('ONE', 'requirement', { ...read(), title: 'Changed', stage: 'design', tasks: [] }),
  )
  assert.deepEqual([tasks(), members(), members('over')], expected)
  assert.equal(tasks().items[0]?.task?.ownerName, 'Before')
  assert.equal(tasks().items[0]?.requirement, id)
  assert.equal(members('all').total, 1)
  assert.equal(members('assigned', 'Now').total, 0)
  const saved = current()
  assert.equal(saved.status, 'closed')
  const legacy = { ...saved, workload: undefined }
  const old = store.atomic(() => store.insert('ONE', 'iteration', legacy))
  const detail = iterationReport.parse(iterationDetails(ctx(), old.id))
  assert.equal(detail.workload, undefined)
  assert.deepEqual(detail.rows, saved.rows)
  assert.throws(
    () => workloadPage(ctx(), old.id, workloadQuery.parse({ view: 'members' })),
    /未记录团队分工/,
  )
  assert.equal(store.count('ONE', 'iterationWorkload'), 1)
  assert.equal(current().id, plan.id)
})

test('HTTP pages are scoped to a project, validate filters and exclude unneeded details', async (t) => {
  const { id, plan, advance, read, post, capacity, config, store, current, close } = desk(t)
  advance('development')
  const input = capacity('developer', 1)
  post(input)
  const other = store.atomic(() => {
    const item = read()
    store.save('ONE', 'requirement', {
      ...item,
      tasks: item.tasks.map((t) => ({ ...t, evidence: 'private report' })),
    })
    store.insert('TWO', 'requirement', { ...item, title: 'Foreign title' }, id)
    store.insert('TWO', 'iteration', current(), plan.id)
    return store.insert('TWO', 'iteration', current())
  })
  const app = await createServer({ store, config, origin: 'https://work.internal' })
  t.after(() => app.close())
  const get = (query: string, key = 'USER_VIEWER', project = 'ONE', iteration = plan.id) =>
    app.inject({
      url: '/api/projects/' + project + '/iterations/' + iteration + '/workload?' + query,
      headers: { host: 'work.internal', authorization: 'Bearer ' + testKey(key) },
    })
  for (const query of [
    '',
    'view=items',
    'view=members&owner=admin',
    'view=members&scope=ready',
    'view=members&offset=1000001',
    'view=tasks&offset=-1',
    'view=tasks&scope=assigned',
    'view=tasks&scope=unsplit&owner=developer',
    'view=tasks&owner=!',
    'view=tasks&limit=300',
    'view=tasks&q=' + 'a'.repeat(181),
    'view=tasks&view=members',
  ])
    assert.equal((await get(query)).statusCode, 400, query)
  assert.equal((await get('view=tasks', 'RUNNER_KEY')).statusCode, 401)
  assert.equal((await get('view=tasks', 'USER_ADMIN', 'ONE', other.id)).statusCode, 404)
  assert.equal((await get('view=members', 'USER_ADMIN', 'TWO')).statusCode, 404)
  const check = async () => {
    const [people, jobs] = await Promise.all([get('view=members'), get('view=tasks')])
    for (const r of [people, jobs]) {
      assert.equal(r.statusCode, 200)
      assert.equal(r.headers['cache-control'], 'no-store')
      assert.ok(
        !/Foreign|test-only|private report|completedBy|evidence|description|dependencies/.test(
          r.body,
        ),
      )
      assert.ok(!r.body.includes(input.reason))
      assert.ok(!r.body.includes(sampleBrief.description))
    }
    assert.equal(people.json().total, 1)
    assert.equal(jobs.json().total, 2)
    assert.equal(people.json().stamp, jobs.json().stamp)
    return [people.json(), jobs.json()]
  }
  const live = await check()
  post(close())
  assert.deepEqual(await check(), live)
})

test('capacity and a frozen transfer replay safely across SQLite restarts', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vo-planning-workload-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, 'workload.sqlite')
  const { plan, advance, read, project, current, member } = desk(t)
  advance('development')
  const clock = () => '2028-02-02T10:00:00.000Z'
  const ctx = (store: Store) => ({ store, project, member: member('product') })
  const post = (store: Store, input: unknown, key: string) =>
    executeCommand(ctx(store), new Runs(store), key, input)
  const report = (store: Store) => iterationDetails(ctx(store), plan.id)
  const page = (store: Store) =>
    workloadPage(ctx(store), plan.id, workloadQuery.parse({ view: 'tasks' }))
  const initial = new Store(file, clock)
  initial.atomic(() => {
    initial.insert('ONE', 'requirement', read(), read().id)
    initial.insert('ONE', 'iteration', current(), plan.id)
  })
  const cap = {
    type: 'iteration.capacity',
    id: plan.id,
    version: 1,
    stamp: report(initial).workload!.stamp,
    owner: 'developer',
    limit: 1,
    reason: 'Cover',
  }
  const capKey = randomUUID()
  const saved = post(initial, cap, capKey)
  const snapshot = report(initial)
  const observed = page(initial)
  initial.close()
  const next = new Store(file, clock)
  assert.deepEqual(post(next, cap, capKey), saved)
  assert.deepEqual(report(next), snapshot)
  const decision = {
    type: 'iteration.close',
    id: plan.id,
    version: saved.version,
    snapshot: snapshot.snapshot,
    destination: 'backlog',
    reason: 'End cycle',
  }
  const key = randomUUID()
  const closed = post(next, decision, key)
  next.close()
  member('developer').name = 'Changed'
  const restored = new Store(file, clock)
  t.after(() => restored.close())
  assert.deepEqual(post(restored, decision, key), closed)
  assert.deepEqual(post(restored, cap, capKey), saved)
  assert.deepEqual(report(restored).workload, snapshot.workload)
  assert.deepEqual(page(restored), observed)
  assert.equal(restored.count('ONE', 'iterationWorkload'), 1)
  for (const type of ['iteration.capacity', 'iteration.close'])
    assert.equal(restored.history('ONE').filter((e) => e.type === type).length, 1)
})

test('at full scope each page is bounded and only reads the selected plan and its requirements', (t) => {
  const { plan, current, advance, report, post, close, read, store, tasks } = desk(t)
  advance('development')
  const item = read()
  const many = Array.from({ length: 100 }, (_, i) => ({
    ...item.tasks[0]!,
    id: 'T-' + (i + 1),
    title: 'Work ' + i,
  }))
  const items = store.atomic(() => {
    const ids = []
    for (let i = 0; i < maxIterationScope; i++) {
      const id = 'ONE-' + (100 + i)
      store.insert('ONE', 'requirement', { ...item, tasks: many, title: 'Scope ' + i }, id)
      ids.push(id)
    }
    store.save('ONE', 'iteration', { ...current(), items: ids })
    return ids
  })
  const total = maxIterationScope * many.length
  const reads = t.mock.method(store, 'get')
  const first = tasks()
  assert.equal(first.items.length, workloadPageSize)
  assert.equal(first.total, total)
  assert.equal(reads.mock.callCount(), 1 + maxIterationScope)
  assert.deepEqual(
    reads.mock.calls.map((r) => r.arguments[2]),
    [plan.id, ...items],
  )
  assert.equal(report().workload?.ready, total)
  assert.equal(tasks('ready', 'developer', 'work 99').total, maxIterationScope)
  const last = tasks('all', undefined, '', total - 1)
  assert.equal(last.items.length, 1)
  assert.equal(last.items[0]?.task?.id, 'T-100')
  assert.equal(last.items[0]?.requirement, items.at(-1))
  post(close())
  reads.mock.resetCalls()
  assert.deepEqual(tasks(), first)
  assert.equal(reads.mock.callCount(), 2)
})
