import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { settings, testKey } from './fixtures.ts'
import { operation, inventory } from './connections-fixture.ts'
import type { Inputs } from '../packages/contracts/catalog.ts'
import { makePlan } from '../packages/contracts/connections.ts'
import { loadConfig } from '../apps/server/config.ts'
import { connectionInventory } from '../apps/server/connections.ts'
import { fromFile, initialize } from '../apps/server/instance.ts'
import { planChanges, activateChanges } from '../scripts/connection-changes.ts'

const link = {
  corpId: 'ww_example',
  botId: 'aibot_example',
  secret: 'BOT_SECRET',
  groups: [{ chatId: 'wr_orders', userId: 'chen' }],
  directUsers: ['lin'],
}

test('WeCom separates group pairs from direct permissions and defaults to strict verification', () => {
  const row = operation('wecom')
  assert.equal(row.values.allowMissingCorp, 'no')
  assert.equal(row.values.allowMissingTime, 'no')
  assert.ok(operation('wecom', { groups: 'wr_a chen\nwr_a lin\nwr_b lin', directUsers: '' }))
  assert.ok(operation('wecom', { groups: '' }))
  assert.ok(operation('wecom', { groups: 'g'.repeat(100) + ' ' + 'u'.repeat(100) }))
  const invalid: Inputs[] = [
    { groups: '', directUsers: '' },
    { groups: 'wr_a' },
    { groups: 'wr_a chen lin' },
    { groups: 'wr_a *' },
    { groups: 'g'.repeat(101) + ' chen' },
    { groups: 'wr_a ' + 'u'.repeat(101) },
    { groups: 'wr_a chen\nwr_a  chen' },
    { groups: 'wr_a aibot_example' },
    { directUsers: 'aibot_example' },
    { directUsers: 'lin\nlin' },
    { directUsers: '*' },
    { directUsers: Array.from({ length: 101 }, (_, i) => 'u' + i).join('\n') },
    { allowMissingCorp: 'true' },
    { allowMissingTime: 'on' },
    { corpId: link.botId },
    { botId: 'https://other.example' },
  ]
  for (const patch of invalid) assert.throws(() => operation('wecom', patch))
  for (const field of [
    'wsUrl',
    'secret',
    'feedback',
    'token',
    'replyTo',
    'receiveReplies',
    'replies',
  ]) {
    assert.throws(() =>
      makePlan(inventory, [{ ...row, values: { ...row.values, [field]: 'injected' } }]),
    )
  }
})

test('direct WeCom settings require dedicated bot identity and credential values across the instance', () => {
  const base = settings()
  assert.equal(Object.hasOwn(loadConfig(base, testKey).projects[0]!, 'wecom'), false)
  const check = (patch: object = {}, second?: object, resolve = testKey) =>
    loadConfig(
      {
        users: base.users,
        projects: [
          { ...base.projects[0], wecom: { ...link, ...patch } },
          ...(second
            ? [{ id: 'TWO', name: 'Other', members: base.projects[0]!.members, wecom: second }]
            : []),
        ],
      },
      resolve,
    )
  assert.deepEqual(check().projects[0]?.wecom, {
    ...link,
    allowMissingCorp: false,
    allowMissingTime: false,
  })
  for (const patch of [
    { feedback: { conversations: ['wr_orders'] } },
    { wsUrl: 'wss://untrusted.example' },
    { allowMissingCorp: 'yes' },
    { allowMissingTime: 1 },
    { groups: [], directUsers: [] },
    { groups: [...link.groups, ...link.groups] },
    { groups: [{ chatId: '*', userId: 'chen' }] },
    { groups: [{ chatId: 'wr_orders', userId: '*' }] },
    { directUsers: [link.botId] },
    { directUsers: ['lin', 'lin'] },
    { secret: 'GITHUB_KEY' },
  ])
    assert.throws(() => check(patch))
  const other = { ...link, botId: 'aibot_other', secret: 'OTHER_SECRET' }
  assert.ok(check({}, other))
  let readCount = 0
  assert.throws(
    () => check({ secret: 'GITHUB_KEY' }, undefined, (key) => testKey(key) + '-' + ++readCount),
    /dedicated/,
  )
  assert.throws(
    () => check({}, { ...other, corpId: 'ww_other', botId: link.botId }),
    /chat application/,
  )
  assert.throws(() => check({}, { ...other, secret: link.secret }), /dedicated/)
  for (const value of [
    testKey('GITHUB_KEY'),
    testKey(other.secret),
    link.botId,
    link.corpId,
    'invalid secret',
    'short',
    'x'.repeat(4097),
  ]) {
    assert.throws(() => check({}, other, (key) => (key === link.secret ? value : testKey(key))))
  }
})

test('review shows only scope digests, requires a host secret and supports removal and rollback', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vo-intake-wecom-plan-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const paths = initialize({
    directory: join(root, 'instance'),
    project: 'ONE',
    name: 'Example',
    owner: 'Owner',
  })
  const current = () => fromFile(paths.config, paths.secrets).projects[0]!
  const before = connectionInventory(current())
  const request = { from: join(root, 'plan.json') }
  const row = operation('wecom', { allowMissingCorp: 'yes' })
  writeFileSync(request.from, JSON.stringify(makePlan(before, [row])))
  const preview = planChanges(paths.dir, request)
  assert.deepEqual(preview.destinations, [
    { key: 'wecom', destination: 'wss://openws.work.weixin.qq.com' },
  ])
  assert.doesNotMatch(JSON.stringify(preview), /ww_example|aibot_example|wr_orders|chen|lin/)
  assert.match(JSON.stringify(preview.policies), /"allowMissingCorp":true/)
  assert.match(JSON.stringify(preview.policies), /"allowMissingTime":false/)
  assert.match(JSON.stringify(preview.policies), /"feedback":false/)
  assert.match(JSON.stringify(preview.policies), /"allowlistDigest":"[0-9a-f]{64}"/)
  const [key] = preview.missing
  assert.ok(key && preview.credentials.some((c) => c.source === 'operator' && c.name === key))
  assert.throws(() => activateChanges(paths.dir, request, preview.approval), /private files/)
  writeFileSync(join(paths.secrets, key), testKey(key), { mode: 0o600 })
  const added = activateChanges(paths.dir, request, preview.approval)
  assert.deepEqual(current().wecom, {
    ...link,
    secret: key,
    allowMissingCorp: true,
    allowMissingTime: false,
  })
  assert.ok(!JSON.stringify(added).includes(testKey(key)))
  assert.throws(() => planChanges(paths.dir, request), /版次/)
  const installed = connectionInventory(current())
  const change = (directUsers: string) => {
    const updated = operation('wecom', { directUsers })
    updated.action = 'replace'
    writeFileSync(request.from, JSON.stringify(makePlan(installed, [updated])))
    return planChanges(paths.dir, request)
  }
  const replacement = change('luo')
  assert.ok(replacement.missing.some((ref) => ref !== key))
  assert.notEqual(change('yang').approval, replacement.approval)
  assert.throws(() => activateChanges(paths.dir, request, replacement.approval), /mismatch/)
  writeFileSync(
    request.from,
    JSON.stringify(makePlan(installed, [{ ...row, action: 'remove', values: {} }])),
  )
  const removed = activateChanges(paths.dir, request, planChanges(paths.dir, request).approval)
  assert.deepEqual(connectionInventory(current()), before)
  const back = { revision: removed.history }
  activateChanges(paths.dir, back, planChanges(paths.dir, back).approval)
  assert.deepEqual(connectionInventory(current()), installed)
})
