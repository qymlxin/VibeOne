import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { receiverConfig, settings } from '../apps/deployer/settings.ts'
import { Journal, Conflict } from '../apps/deployer/journal.ts'
import { deploymentReceipt } from '../packages/plugin-sdk/src/delivery.ts'
import { config, order, rollback, secrets, current, next } from './deployer-fixture.ts'
function scratch(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'vibeone-receiver-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}
test('receiver configuration pins explicit origins and reloads separate scoped file credentials', (t) => {
  for (const override of [
    { workspace: 'http://delivery.example' },
    { workspace: config.workspace + '/' },
    { kubernetes: 'http://127.0.0.1:6443' },
    { kubernetes: 'https://user:secret@example.com' },
    { kubernetes: 'https://api.example/prefix' },
    { image: { ...config.image, uid: 'orders' } },
    { image: { ...config.image, container: '../api' } },
    { port: 80 },
    { rolloutSeconds: 0 },
    { shell: 'disabled' },
  ])
    assert.equal(receiverConfig.safeParse({ ...config, ...override }).success, false)
  const root = scratch(t),
    dir = join(root, 'secrets')
  mkdirSync(dir)
  writeFileSync(join(root, 'config.json'), JSON.stringify(config))
  const creds = secrets()
  writeFileSync(join(dir, 'DEPLOY_SIGN'), creds.signingKey)
  writeFileSync(join(dir, 'DEPLOY_RECEIPT'), creds.receiptKey)
  const token = join(dir, 'KUBE_TOKEN')
  assert.throws(() => settings(root))
  writeFileSync(token, creds.token)
  const options = settings(root)
  assert.deepEqual(options.spec, config)
  assert.deepEqual(options.secrets(), creds)
  writeFileSync(token, randomUUID())
  assert.notEqual(options.secrets().token, creds.token)
  writeFileSync(token, creds.receiptKey)
  assert.throws(options.secrets, /distinct/)
})
test('a durable destination serializes writes, preserves receipts and prevents duplicate dispatch across processes', (t) => {
  const path = join(scratch(t), 'journal.sqlite')
  const one = new Journal(path, config),
    two = new Journal(path, config)
  const job = order()
  assert.throws(() => one.reserve(rollback(job)), Conflict)
  assert.throws(() => one.reserve({ ...job, fallback: job.artifact }), Conflict)
  const { entry, fresh } = one.reserve(job)
  assert.ok(fresh)
  assert.equal(two.reserve(job).fresh, false)
  assert.throws(() => two.reserve({ ...job, requirement: 'ONE-8' }), Conflict)
  assert.throws(() => two.reserve(order()), Conflict)
  const change = { generation: 5, resourceVersion: '9001', previous: current, next }
  const sent = one.move(entry, { state: 'applying', change })
  assert.throws(() => two.move(entry, { state: 'applying', change }), Conflict)
  const held = two.move(sent, { state: 'uncertain' })
  assert.throws(() => one.move(held, { state: 'applying', change }), Conflict)
  const report = deploymentReceipt(job, true, 'Verified generation')
  assert.throws(
    () => one.move(held, { state: 'receipt', report: { ...report, attempt: randomUUID() } }),
    Conflict,
  )
  one.move(held, { state: 'receipt', report })
  two.close()
  one.close()
  assert.throws(
    () => new Journal(path, { ...config, image: { ...config.image, uid: randomUUID() } }),
    /different/,
  )
  const journal = new Journal(path, config)
  try {
    const stored = journal.active()!
    assert.deepEqual(stored.report, report)
    assert.throws(() => journal.reserve(rollback(job)), Conflict)
    journal.move(stored, { state: 'settled' })
    assert.equal(journal.reserve(job).fresh, false)
    assert.throws(() => journal.reserve({ ...job, attempt: randomUUID() }), Conflict)
    assert.throws(() => journal.reserve({ ...rollback(job), requirement: 'ONE-3' }), Conflict)
    assert.equal(journal.reserve(rollback(job)).fresh, true)
  } finally {
    journal.close()
  }
})
