import test from 'node:test'
import assert from 'node:assert/strict'
import { compileConnections, connectionInventory } from '../apps/server/connections.ts'
import { createServer } from '../apps/server/server.ts'
import { resourceTypes } from '../packages/contracts/model.ts'
import { makePlan } from '../packages/contracts/connections.ts'
import { fixture, testKey } from './fixtures.ts'
import { operation, fields } from './connections-fixture.ts'
test('the catalog maps every template into a fully validated project without changing its current settings', (t) => {
  const { project } = fixture(t)
  const before = JSON.stringify(project),
    inventory = connectionInventory(project)
  const ops = Object.keys(fields)
    .filter((kind) => kind !== 'manual')
    .map((kind) => {
      const next = operation(kind)
      if (inventory.installed.some((x) => x.key === next.key)) next.action = 'replace'
      return next
    })
  const input = makePlan(inventory, ops)
  const { updated, review } = compileConnections(project, input)
  assert.deepEqual(review.issues, [])
  assert.equal(updated.resources.length, resourceTypes.length + 1)
  assert.deepEqual(updated.runnerPolicy?.engines, ['codex', 'claude'])
  assert.ok(updated.auditKey)
  assert.notEqual(updated.auditKey, updated.metricsKey)
  assert.equal(updated.runnerKey, project.runnerKey)
  assert.notEqual(updated.github?.secret, project.github?.secret)
  assert.equal(updated.environments[1]?.delivery, 'webhook')
  assert.deepEqual(updated.promotionPath, ['stage', 'live'])
  assert.ok(review.credentials.some((r) => r.source === 'operator' && r.purpose.includes('飞书')))
  assert.ok(
    review.credentials.some((r) => r.source === 'generated' && r.purpose.includes('签名发布环境')),
  )
  assert.ok(
    review.credentials.some((r) => r.source === 'preserved' && r.name === project.runnerKey),
  )
  assert.equal(new Set(review.credentials.map((r) => r.name)).size, review.credentials.length)
  assert.equal(JSON.stringify(project), before)
  assert.deepEqual(compileConnections(project, input), { plan: input, review, updated })
  assert.throws(() => compileConnections(updated, input), /版次/)
  const newTarget = makePlan(inventory, [operation('http')])
  const changed = makePlan(inventory, [
    operation('http', { auth: 'yes', url: 'https://other.example' }),
  ])
  assert.equal(compileConnections(project, newTarget).review.credentials.length, 0)
  assert.notEqual(
    compileConnections(project, changed).review.credentials[0]?.name,
    compileConnections(project, makePlan(inventory, [operation('http', { auth: 'yes' })])).review
      .credentials[0]?.name,
  )
})
test('checks environment, source verification, promotion dependencies and removals before exporting', (t) => {
  const { project } = fixture(t)
  const inventory = connectionInventory(project)
  for (const operations of [
    [operation('runtime')],
    [operation('webhook')],
    [operation('promotion')],
    [
      operation('quality'),
      { key: 'runner', kind: 'runner', action: 'remove' as const, values: {} },
    ],
    [{ key: 'resource/probe', kind: 'http', action: 'remove' as const, values: {} }],
  ]) {
    const { review } = compileConnections(project, makePlan(inventory, operations))
    assert.ok(review.issues.length > 0)
  }
  const row = operation('intake')
  assert.throws(() => compileConnections(project, makePlan(inventory, [row])), /变更/)
  const bot = operation('bot', { provider: 'bailian', workspace: 'demo' })
  assert.equal(
    compileConnections(project, makePlan(inventory, [bot])).updated.bot?.provider,
    'bailian',
  )
})
test('only administrators can inspect or preview, without leaking current endpoints or mutating project state', async (t) => {
  const { store, config, project } = fixture(t)
  const app = await createServer({ config, store, origin: 'https://work.example' })
  t.after(() => app.close())
  const url = '/api/projects/ONE/connections'
  const as = (role: string) => ({
    host: 'work.example',
    authorization: 'Bearer ' + testKey('USER_' + role),
  })
  const preview = (payload: object, role = 'ADMIN') =>
    app.inject({ url: url + '/preview', method: 'POST', payload, headers: as(role) })
  const current = await app.inject({ url, headers: as('ADMIN') })
  assert.equal(current.statusCode, 200)
  assert.equal(current.headers['cache-control'], 'no-store')
  assert.doesNotMatch(current.body, /api\.example|org\/repo|GITHUB_KEY|test-only/)
  const plan = makePlan(current.json(), [operation('feishu')])
  for (const role of ['VIEWER', 'REVIEWER', 'OPERATOR', 'DEVELOPER']) {
    assert.equal((await app.inject({ url, headers: as(role) })).statusCode, 403)
    assert.equal((await preview(plan, role)).statusCode, 403)
  }
  const res = await preview(plan)
  assert.equal(res.statusCode, 200)
  assert.deepEqual(res.json().issues, [])
  assert.equal(res.json().credentials[0].source, 'operator')
  assert.doesNotMatch(res.body, /chat1|app1|test-only/)
  const empty = { ...plan, revision: 'new', project: 'ELSEWHERE' }
  const fresh = await preview(empty)
  assert.equal(fresh.statusCode, 200)
  assert.match(fresh.json().credentials[0].name, /^VO_ELSEWHERE_/)
  assert.equal((await preview(empty, 'VIEWER')).statusCode, 403)
  assert.equal((await preview({ ...plan, project: 'ELSEWHERE' })).statusCode, 422)
  assert.equal((await preview({ ...empty, changes: [operation('security')] })).statusCode, 422)
  assert.equal(
    (await preview({ ...empty, changes: [{ ...plan.changes[0], action: 'replace' }] })).statusCode,
    422,
  )
  const bad = await preview({ ...plan, project: 'TWO', raw: 'secret-value' })
  assert.equal(bad.statusCode, 422)
  assert.doesNotMatch(bad.body, /secret-value/)
  assert.equal(project.feishu, undefined)
  assert.deepEqual(store.history('ONE'), [])
})

test('feedback permissions are disabled by default and require narrow allowlists or separate posting credentials', (t) => {
  const { project } = fixture(t)
  const current = connectionInventory(project)
  const normal = makePlan(current, [operation('feishu')])
  assert.equal(compileConnections(project, normal).updated.feishu?.feedback, undefined)
  assert.throws(() => operation('feishu', { feedback: 'yes', replyTo: 'wrong' }), /白名单/)
  assert.throws(() => operation('dingtalk', { feedback: 'yes', replyTo: 'chat1' }), /机器人/)
  assert.throws(() => operation('jira', { feedback: 'yes' }), /云端/)
  const changes = [
    operation('feishu', { feedback: 'yes', replyTo: 'chat1' }),
    operation('dingtalk', { feedback: 'yes', replyTo: 'chat1', robot: 'robot1' }),
    operation('github', { feedback: 'yes' }),
    operation('gitlab', { feedback: 'yes' }),
    operation('jira', { feedback: 'yes', cloudId: '348811a6-b9cf-4ca4-8699-731652a8cbfb' }),
  ]
  for (const c of changes) if (current.installed.some((i) => i.key === c.key)) c.action = 'replace'
  const result = compileConnections(project, makePlan(current, changes))
  assert.deepEqual(result.review.issues, [])
  assert.deepEqual(result.updated.feishu?.feedback?.conversations, ['chat1'])
  assert.equal(result.updated.dingtalk?.feedback?.robotCode, 'robot1')
  assert.equal(
    result.review.credentials.filter(
      (c) => c.source === 'operator' && c.purpose.includes('COMMENT'),
    ).length,
    3,
  )
  assert.notEqual(result.updated.github?.secret, result.updated.github?.feedback?.token)
})
