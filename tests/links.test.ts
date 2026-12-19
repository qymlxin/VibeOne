import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { executeCommand } from '../apps/server/commands.ts'
import { Runs } from '../apps/server/runs.ts'
import { Store } from '../apps/server/store.ts'
import { detail, links } from '../apps/server/views.ts'
import { createServer } from '../apps/server/server.ts'
import { linkedRequirements } from '../packages/contracts/links.ts'
import type { Permission } from '../packages/contracts/model.ts'
import { sampleBrief, scenario, testKey } from './fixtures.ts'

function setup(t: TestContext) {
  const s = scenario(t)
  const runs = new Runs(s.store)
  const command = (data: unknown, role: Permission = 'product', key = randomUUID()) =>
    executeCommand(s.ctx(role), runs, key, data)
  const create = (items: string[] = []) => ({
    type: 'requirement.create',
    items,
    value: { ...sampleBrief, title: '订单导出优化' },
  })
  const proposal = () => ({
    ...create(),
    follows: { id: s.id, version: s.read().version, reason: '支持另一个地区' },
  })
  const report = (attach: boolean) => {
    const { id } = command(
      {
        type: 'incident.report',
        title: '服务超时',
        detail: '导出高峰期超时',
        severity: 'warning',
        requirement: attach ? s.id : undefined,
      },
      'operator',
    )
    command({ type: 'incident.followUp', id, version: 1 }, 'operator')
    return { id, intake: s.store.get('ONE', 'incident', id).intake! }
  }
  return { ...s, command, create, proposal, report }
}
test('a reviewed scope produces a new independent revision with two audit entries and safe replay', (t) => {
  const { command, id, advance, ctx, proposal, read, store } = setup(t)
  advance('development')
  const before = read(),
    key = randomUUID(),
    input = proposal()
  const child = command(input, 'product', key)
  assert.deepEqual(command(input, 'product', key), child)
  assert.notEqual(child.id, id)
  assert.deepEqual(read(), before)
  const item = store.get('ONE', 'requirement', child.id)
  assert.equal(item.version, 1)
  assert.equal(item.stage, 'definition')
  assert.deepEqual(item.follows, input.follows)
  assert.deepEqual(item.designs, [])
  assert.deepEqual([...item.decisions, ...item.releases, ...item.tasks], [])
  const parent = detail(ctx('viewer'), id)
  assert.equal(
    parent.events.filter((e) => e.type === 'requirement.followed' && e.subject === child.id).length,
    1,
  )
  assert.deepEqual(parent.links.items, [
    {
      id: child.id,
      title: input.value.title,
      stage: 'definition',
      via: 'scope',
      direction: 'followUp',
      subject: child.id,
      reason: input.follows.reason,
      originVersion: before.version,
    },
  ])
  const origin = detail(ctx('developer'), child.id)
  assert.equal(
    origin.events.filter((e) => e.type === 'requirement.origin' && e.subject === id).length,
    1,
  )
  assert.equal(origin.links.items[0]?.id, id)
  assert.equal(origin.links.items[0]?.direction, 'origin')
  command({ type: 'requirement.confirm', id: child.id, version: 1 })
  assert.equal(links(ctx(), id).items[0]?.stage, 'design')
  command({ ...proposal(), follows: { ...input.follows, id: child.id, version: 2 } })
  assert.equal(links(ctx(), id).total, 1)
  assert.deepEqual(
    links(ctx(), child.id).items.map((i) => i.direction),
    ['origin', 'followUp'],
  )
})
test('rejects unconfirmed, stale, missing and foreign sources without consuming intake or sequence', (t) => {
  const { command, advance, ctx, proposal, store, project } = setup(t)
  const stale = proposal()
  assert.throws(() => command(stale), /未确认/)
  advance('design')
  const intake = command({ type: 'intake.add', text: '增加一种导出格式' })
  assert.throws(() => command({ ...stale, items: [intake.id] }), /已更新/)
  assert.equal(store.get('ONE', 'intake', intake.id).state, 'pending')
  assert.throws(() => command(proposal(), 'developer'), /权限/)
  const input = proposal()
  assert.throws(() => command({ ...input, follows: { ...input.follows, id: 'TWO-77' } }), /未找到/)
  assert.throws(
    () =>
      executeCommand(
        { ...ctx(), project: { ...project, id: 'TWO' } },
        new Runs(store),
        randomUUID(),
        input,
      ),
    /未找到/,
  )
  assert.throws(() => command({ ...input, follows: { ...input.follows, reason: '  ' } }))
  assert.equal(command(input).id, 'ONE-2')
})
test('multiple real incidents retain individual reasons, including late links and existing intake on upgrade', (t) => {
  const { store, command, ctx, id, report, create, read } = setup(t)
  const a = report(true),
    b = report(false),
    self = report(true)
  assert.equal(links(ctx(), id).total, 0)
  const target = command(create([a.intake, b.intake]))
  command({ type: 'intake.link', id, version: read().version, items: [self.intake] })
  assert.equal(links(ctx(), id).total, 1)
  assert.equal(links(ctx(), target.id).items[0]?.id, id)
  command({ type: 'incident.link', id: b.id, version: 2, requirement: id }, 'operator')
  const related = links(ctx(), id)
  assert.equal(related.total, 2)
  assert.deepEqual(new Set(related.items.map((i) => i.subject)), new Set([a.id, b.id]))
  assert.ok(
    related.items.every(
      (i) =>
        i.reason === '服务超时' &&
        i.id === target.id &&
        i.via === 'incident' &&
        i.direction === 'followUp',
    ),
  )
  const dir = mkdtempSync(join(tmpdir(), 'vibe-links-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'snapshot.sqlite')
  store.db.prepare('VACUUM INTO ?').run(path)
  const previous = new Store(path)
  previous.db.exec(
    'DROP TRIGGER queue_create; DROP TRIGGER queue_save; DROP TRIGGER queue_delete; DROP TABLE requirement_people; DROP TABLE requirement_queue; DROP TABLE project_members; DROP INDEX runner_starts; DROP VIEW requirement_links; DROP INDEX follows_origin; PRAGMA user_version=2',
  )
  previous.close()
  const reopened = new Store(path)
  t.after(() => reopened.close())
  const restored = { ...ctx(), store: reopened }
  assert.deepEqual(links(restored, id), related)
  assert.equal(links(restored, target.id).total, 2)
  reopened.db
    .prepare("DELETE FROM records WHERE project=? AND kind='requirement' AND id=?")
    .run('ONE', target.id)
  assert.equal(links(restored, id).total, 0)
})
test('detail previews two and the authenticated link reader paginates by forty with stable ties', async (t) => {
  const { id, ctx, command, proposal, advance, config, store } = setup(t)
  advance('design')
  const from = proposal()
  const all = new Set(Array.from({ length: 41 }, () => command(from).id))
  const data = detail(ctx(), id)
  assert.equal(data.links.total, 41)
  assert.equal(data.links.items.length, 2)
  const service = await createServer({ store, config, origin: 'https://example.test' })
  t.after(() => service.close())
  const endpoint = '/api/projects/ONE/requirements/' + id + '/links'
  const read = (url = endpoint, token = 'USER_VIEWER') =>
    service.inject({
      method: 'GET',
      url,
      headers: { host: 'example.test', authorization: 'Bearer ' + testKey(token) },
    })
  assert.equal((await read(endpoint, 'RUNNER_KEY')).statusCode, 401)
  assert.equal((await read(endpoint.replace('/ONE/', '/TWO/'))).statusCode, 404)
  assert.equal((await read(endpoint.replace(id, 'OTHER'))).statusCode, 404)
  assert.equal((await read(endpoint + '?offset=-1')).statusCode, 400)
  const one = linkedRequirements.parse((await read()).json())
  const two = linkedRequirements.parse((await read(endpoint + '?offset=40')).json())
  assert.equal(one.items.length, 40)
  assert.deepEqual(data.links.items, one.items.slice(0, 2))
  assert.equal(two.items.length, 1)
  assert.deepEqual(new Set(one.items.concat(two.items).map((i) => i.id)), all)
  assert.deepEqual((await read(endpoint + '?offset=80')).json(), {
    total: 41,
    offset: 80,
    items: [],
  })
})
