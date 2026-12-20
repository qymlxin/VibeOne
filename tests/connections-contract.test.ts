import assert from 'node:assert/strict'
import test from 'node:test'
import { catalog } from '../packages/contracts/catalog.ts'
import { normalizePlan, restorePlan } from '../packages/contracts/connections.ts'
import { fields, inventory, operation, simplePlan } from './connections-fixture.ts'
test('every connection template has one identity, normalized defaults and round-trips without credential data', () => {
  const names = catalog.map((c) => c.kind)
  assert.deepEqual([...names].sort(), Object.keys(fields).sort())
  for (const type of names) {
    const plan = simplePlan(type)
    assert.deepEqual(restorePlan(inventory, JSON.stringify(plan)), plan.changes)
    assert.equal(JSON.stringify(plan).includes('secret'), false)
    assert.throws(() => normalizePlan({ ...plan, changes: [...plan.changes, ...plan.changes] }))
  }
  const bot = operation('bot', { region: 'cn-beijing', workspace: 'ws' })
  assert.equal(bot.values.region, undefined)
  assert.equal(
    operation('bot', { provider: 'bailian', workspace: 'ws' }).values.region,
    'cn-beijing',
  )
})
test('import cannot add credentials, privileged properties, restricted providers or arbitrary redirect parameters', () => {
  const original = simplePlan('http'),
    row = original.changes[0]!
  for (const extra of [
    { secret: 'not-a-value' },
    { key: 'OWNER' },
    { token: 'unsafe' },
    { url: 'https://name:passwd@shop.example' },
    { url: 'https://shop.example/?bearer=raw' },
    { url: 'http://internal.example/' },
    { url: 'https://x/y#fragment' },
  ]) {
    assert.throws(() =>
      normalizePlan({ ...original, changes: [{ ...row, values: { ...row.values, ...extra } }] }),
    )
  }
  assert.throws(() => normalizePlan({ ...original, users: [] }))
  assert.throws(() => normalizePlan({ ...original, changes: [{ ...row, key: 'resource/other' }] }))
  for (const dependsOn of [
    'api',
    'db,db',
    'db,api',
    Array.from({ length: 51 }, (_, i) => 'id' + i).join(','),
  ])
    assert.throws(() => operation('dependency', { dependsOn }))
  assert.throws(() => operation('runner', { engines: 'acp' }))
  assert.throws(() => operation('runner', { dailyStarts: '0' }))
  for (const monthlyStarts of ['0', '1.25', '3100001'])
    assert.throws(() => operation('runner', { monthlyStarts }))
  assert.throws(() => operation('quality', { source: 'https://name:pass@ci.example' }))
  assert.throws(() => operation('promotion', { path: 'same,same' }))
  assert.throws(() => operation('kubernetes', { pinned: 'yes', auth: 'no' }))
  assert.throws(() =>
    restorePlan({ ...inventory, revision: 'a'.repeat(64) }, JSON.stringify(original)),
  )
  assert.throws(() => restorePlan({ ...inventory, project: 'OTHER' }, JSON.stringify(original)))
  assert.throws(() =>
    restorePlan(
      { ...inventory, installed: [{ kind: 'http', key: row.key, label: 'Existing' }] },
      JSON.stringify(original),
    ),
  )
  assert.throws(() =>
    normalizePlan({
      ...original,
      revision: 'new',
      changes: [{ ...row, action: 'remove', values: {} }],
    }),
  )
})
