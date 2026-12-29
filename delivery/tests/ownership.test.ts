import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Directory } from '../apps/server/directory.ts'
import { ownedWork } from '../apps/server/ownership.ts'
import { createServer } from '../apps/server/server.ts'
import { ownershipPage, ownershipPageSize } from '../packages/contracts/ownership.ts'
import { scenario, sampleBrief, testKey } from './fixtures.ts'
import { triage } from '../apps/server/intake.ts'
import { iterationDetails } from '../apps/server/iteration-views.ts'

test('observers cannot be made coordinators and invalid prior assignments require recovery', (t) => {
  const { ctx, id, read, store, member, change } = scenario(t)
  const value = { ...sampleBrief, owner: 'viewer' }
  assert.throws(
    () => store.atomic(() => triage(ctx(), { type: 'requirement.create', value, items: [] })),
    /负责人/,
  )
  assert.throws(() => change({ type: 'requirement.update', value }), /负责人/)
  member('product').roles = ['viewer']
  assert.throws(() => change({ type: 'requirement.confirm' }), /负责人/)
  assert.equal(read().version, 1)
  change({ type: 'requirement.update', value: { ...value, owner: 'operator' } })
  assert.match(store.history('ONE', { requirement: id })[0]!.note, /product → operator/)
  change({ type: 'requirement.confirm' })
  assert.equal(read().stage, 'design')
})

test('iteration risk includes incompatible open task roles but preserves finished work', (t) => {
  const { ctx, id, member, store, advance, read, change } = scenario(t)
  advance('development')
  const plan = store.atomic(() =>
    store.insert('ONE', 'iteration', {
      status: 'open',
      name: 'R',
      goal: 'Export',
      start: '2027-01-01',
      end: '2027-01-10',
      items: [id],
    }),
  )
  const risks = () => iterationDetails(ctx(), plan.id).rows[0]!.risks
  assert.deepEqual(risks(), [])
  member('developer').roles = ['operator']
  assert.deepEqual(risks(), ['owner'])
  change({ type: 'task.move', taskId: read().tasks[0]!.id, status: 'done', evidence: 'Test run' })
  change({ type: 'task.reassign', taskId: read().tasks[1]!.id, owner: 'admin', reason: 'Coverage' })
  assert.deepEqual(risks(), [])
  member('product').roles = ['viewer']
  assert.deepEqual(risks(), ['owner'])
})

test('indexed queue checks specialist roles before paging and ignores finished work', (t) => {
  const { ctx, id, read, change, store, advance, member } = scenario(t)
  advance('design')
  change({
    type: 'task.import',
    items: [
      { title: 'QA', role: 'qa', after: [] },
      { title: 'Deploy', role: 'sre', after: [] },
      { title: 'Code', role: 'backend', after: [] },
    ],
    owners: ['reviewer', 'operator', 'developer'],
  })
  const list = (raw: unknown = {}) => ownershipPage.parse(ownedWork(ctx('product'), raw))
  assert.equal(list().total, 0)
  member('developer').roles = ['reviewer']
  member('operator').roles = ['reviewer']
  assert.deepEqual(
    list().items[0]!.positions.map((p) => p.task!.id),
    ['T-2', 'T-3'],
  )
  assert.deepEqual(
    list({ member: 'reviewer' }).items[0]!.positions.map((p) => p.health),
    ['assigned'],
  )
  assert.equal(list({ requirement: id }).items[0]!.positions.length, 4)
  store.atomic(() => {
    const item = read()
    item.tasks[1]!.status = 'done'
    store.save('ONE', 'requirement', item)
    for (let i = 0; i < ownershipPageSize + 1; i++)
      triage(ctx(), {
        type: 'requirement.create',
        value: { ...sampleBrief, owner: 'operator', priority: i === 0 ? 0 : 2 },
        items: [],
      })
    store.insert('ONE', 'requirement', { ...item, stage: 'done', owner: 'operator' }, 'ONE-900')
    store.insert('TWO', 'requirement', { ...item, title: 'Private' }, 'TWO-1')
  })
  member('operator').roles = ['viewer']
  const page = list()
  assert.equal(page.total, ownershipPageSize + 2)
  assert.equal(page.items[0]!.id, 'ONE-2')
  assert.deepEqual(
    page.items[1]!.positions.map((p) => p.task!.id),
    ['T-3'],
  )
  assert.equal(page.items.length, ownershipPageSize)
  assert.equal(list({ offset: String(ownershipPageSize) }).items.length, 2)
  assert.equal(list({ offset: 999 }).total, page.total)
  assert.equal(list({ member: 'operator' }).total, ownershipPageSize + 1)
  assert.equal(list({ requirement: 'ONE-900' }).total, 0)
  assert.equal(list({ requirement: 'TWO-1' }).total, 0)
})

test('disabled local accounts and missing configured members are recoverable without account details', (t) => {
  const { store, config, ctx, change, advance, project } = scenario(t)
  const directory = new Directory(config, store)
  const issued = directory.change(ctx(), {
    action: 'invite',
    name: '离岗',
    roles: ['developer'],
    request: randomUUID(),
  })
  const { token } = directory.redeem({ code: issued.code })
  change({ type: 'requirement.update', value: { ...sampleBrief, owner: issued.id } })
  advance('development')
  assert.equal(ownedWork(ctx(), {}).total, 0)
  directory.change(ctx(), { action: 'disable', id: issued.id, version: 2 })
  project.members = project.members.filter((m) => m.id !== 'developer')
  const list = ownedWork(ctx('product'), {})
  assert.deepEqual(
    list.items[0]!.positions.map((p) => [p.from, p.name, p.health]),
    [
      [issued.id, '离岗', 'missing'],
      ['developer', undefined, 'missing'],
      ['developer', undefined, 'missing'],
    ],
  )
  assert.equal(ownedWork(ctx(), { member: issued.id }).items[0]!.positions.length, 1)
  const body = JSON.stringify(list)
  for (const hidden of [issued.code!, token, sampleBrief.description])
    assert.ok(!body.includes(hidden))
})

test('ownership HTTP scope is visible only to product and admins in this project', async (t) => {
  const { store, config, id } = scenario(t)
  const app = await createServer({ store, config, origin: 'https://work.internal' })
  t.after(() => app.close())
  const get = (q: string, token = 'USER_PRODUCT') =>
    app.inject({
      url: '/api/projects/ONE/ownership?' + q,
      headers: { host: 'work.internal', authorization: 'Bearer ' + testKey(token) },
    })
  for (const token of ['USER_DEVELOPER', 'USER_OPERATOR', 'USER_REVIEWER', 'USER_VIEWER'])
    assert.equal((await get('invalid=true', token)).statusCode, 403)
  assert.equal((await get('', 'RUNNER_KEY')).statusCode, 401)
  for (const q of [
    'member=foo&requirement=' + id,
    'offset=-1',
    'member=user&member=admin',
    'extra=true',
  ])
    assert.equal((await get(q)).statusCode, 400)
  for (const token of ['USER_ADMIN', 'USER_PRODUCT']) {
    const response = await get('requirement=' + id, token)
    assert.equal(response.statusCode, 200)
    assert.equal(response.headers['cache-control'], 'no-store')
    assert.equal(ownershipPage.parse(response.json()).items[0]?.positions[0]?.from, 'product')
    assert.ok(!response.body.includes(sampleBrief.description))
  }
})
