import test from 'node:test'
import assert from 'node:assert/strict'
import { scenario, sampleBrief, testKey } from './fixtures.ts'
import { Runs } from '../apps/server/runs.ts'
import { ChatConnections } from '../apps/server/chat.ts'
import { executeCommand } from '../apps/server/commands.ts'
import { detail, page, pageQuery, workspace } from '../apps/server/views.ts'

test('replayed commands return the first result but cannot apply different data', (t) => {
  const { ctx, store } = scenario(t)
  const runs = new Runs(store)
  const input = { type: 'requirement.create', value: sampleBrief, items: [] }
  const call = (raw: unknown) => executeCommand(ctx('product'), runs, 'req1', raw)
  const record = call(input)
  assert.deepEqual(call(input), record)
  assert.throws(() => call({ ...input, value: { ...sampleBrief, title: 'changed' } }), /请求编号/)
  assert.equal(store.count('ONE', 'requirement'), 2)
  const query = pageQuery.parse({ kind: 'requirement', q: '导出', limit: 1 })
  const result = page(ctx('viewer'), query)
  assert.equal(result.total, 2)
  assert.equal(result.items.length, 1)
  assert.equal(page(ctx(), pageQuery.parse({ kind: 'requirement', q: "' OR 1=1 --" })).total, 0)
})
test('queues, comments and scoped favorites share the same record and expose no private configuration', (t) => {
  const { ctx, store, id, advance } = scenario(t)
  const runs = new Runs(store),
    chats = new ChatConnections()
  const info = () => workspace(ctx('reviewer'), runs, chats)
  const overview = JSON.stringify(info())
  for (const value of [testKey('RUNNER_KEY'), 'GITHUB_KEY', 'https://api.example.org'])
    assert.ok(!overview.includes(value))
  assert.equal(info().counts.reviews, 0)
  advance('review')
  assert.equal(info().counts.reviews, 1)
  assert.equal(workspace(ctx('viewer'), runs, chats).counts.reviews, 0)
  const command = { id, type: 'comment.add', text: 'Need accessibility checks' }
  assert.throws(() => executeCommand(ctx('viewer'), runs, 'c1', command), /权限/)
  executeCommand(ctx('reviewer'), runs, 'c1', command)
  assert.equal(detail(ctx('developer'), id).comments[0]?.text, command.text)
  assert.equal(page(ctx(), pageQuery.parse({ kind: 'audit', q: 'accessibility' })).total, 1)
  executeCommand(ctx('viewer'), runs, 'f1', { type: 'favorite.set', id, active: true })
  const query = pageQuery.parse({ kind: 'requirement', scope: 'following' })
  assert.equal(page(ctx('viewer'), query).total, 1)
  assert.equal(page(ctx('admin'), query).total, 0)
})
