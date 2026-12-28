import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import {
  chmodSync,
  linkSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initialize } from '../apps/server/instance.ts'
import { demoConfig } from '../apps/server/demo.ts'
import { inspect, localDirectory, readBounded, runtime, storage } from '../scripts/support-files.ts'
import { readSettings } from '../scripts/support-settings.ts'

function fixture(t: TestContext) {
  const base = mkdtempSync(join(tmpdir(), 'vo-intake-support-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  return {
    base,
    ...initialize({
      directory: join(base, 'company'),
      project: 'CANARY',
      name: 'Private Project',
      owner: 'Private Owner',
      runner: true,
      intake: true,
      metrics: true,
      alerts: true,
    }),
  }
}

test('support reports static coverage and file metadata without validating or exposing credentials', (t) => {
  const f = fixture(t)
  const keys = readdirSync(f.secrets).map((key) => join(f.secrets, key))
  const [empty, absent, linked, exposed, unreadable] = keys
  assert.ok(empty && absent && linked && exposed && unreadable)
  writeFileSync(empty, '')
  rmSync(absent)
  rmSync(linked)
  symlinkSync(f.config, linked)
  chmodSync(exposed, 0o644)
  writeFileSync(unreadable, '\nmalformed\r\n')
  chmodSync(unreadable, 0)
  const s = readSettings(f.dir)
  assert.ok(s.state === 'ready')
  assert.equal(s.projects, 1)
  assert.deepEqual(s.references, {
    state: 'checked',
    total: keys.length,
    missing: 1,
    unsafe: 2,
    shared: process.platform === 'win32' ? 0 : 1,
    unreadable: 0,
  })
  assert.equal(s.coverage.runner, 1)
  assert.equal(s.coverage.intakeApi, 1)
  assert.equal(s.coverage.chat, 0)
  assert.equal(s.coverage.deployment, 0)
  const disk = storage(f.dir)
  assert.equal(disk.database, 'missing')
  assert.notEqual(disk.available, 'unknown')
  assert.equal(runtime().node, process.versions.node)
  assert.doesNotMatch(JSON.stringify([disk, s]), /CANARY|Private|malformed|VIBEONE|company/)
})

test('a WeCom-only project counts once without disclosing bot identities or credential names', (t) => {
  const f = fixture(t)
  const settings = JSON.parse(readFileSync(f.config, 'utf8'))
  settings.projects[0].wecom = {
    corpId: 'ww_private_example',
    botId: 'aibot_private_example',
    secret: 'CANARY_BOT_SECRET',
    groups: [{ chatId: 'wr_orders', userId: 'employee_secret' }],
    directUsers: ['staff_secret'],
  }
  writeFileSync(f.config, JSON.stringify(settings))
  const report = readSettings(f.dir)
  assert.ok(report.state === 'ready')
  assert.equal(report.coverage.chat, 1)
  assert.equal(report.references.state, 'checked')
  assert.doesNotMatch(JSON.stringify(report), /secret|private|wecom|orders|canary/i)
})

test('deployment checks distinguish missing build evidence, missing receipts and cross-environment checks', (t) => {
  const f = fixture(t)
  const settings = demoConfig('https://canary.invalid')
  const project = settings.projects[0]!
  const target = project.environments[0]!
  target.production = true
  target.checks = ['portal']
  writeFileSync(f.config, JSON.stringify(settings))
  const inconsistent = readSettings(f.dir)
  assert.ok(inconsistent.state === 'inconsistent')
  assert.equal(inconsistent.references.state, 'incomplete')
  assert.equal(inconsistent.projects, 2)
  assert.equal(inconsistent.coverage.production, 1)
  assert.equal(inconsistent.coverage.deployment, 1)
  assert.deepEqual(inconsistent.targets, {
    total: 2,
    production: 1,
    productionWithoutBuilds: 1,
    productionWithoutReceipt: 1,
    invalidChecks: 1,
  })
  project.environments[0] = {
    ...target,
    delivery: 'webhook',
    checks: ['trial-http'],
    url: 'https://canary.invalid/deploy',
    signingKey: 'DEPLOY_KEY',
    receiptKey: 'RESULT_KEY',
  }
  project.gitlab = {
    secret: 'GITLAB_KEY',
    projectId: 100,
    projectUrl: 'https://canary.invalid/team/repo',
  }
  project.bot = { provider: 'enterprise', key: 'BOT_KEY', url: 'https://draft.canary.invalid/v1' }
  writeFileSync(f.config, JSON.stringify(settings))
  const ready = readSettings(f.dir)
  assert.ok(ready.state === 'ready')
  assert.equal(ready.coverage.drafting, 1)
  assert.equal(ready.coverage.issues, 1)
  assert.equal(ready.targets.productionWithoutBuilds, 1)
  assert.equal(ready.targets.productionWithoutReceipt, 0)
  assert.equal(ready.targets.invalidChecks, 0)
  assert.doesNotMatch(JSON.stringify(ready), /canary|team|GITLAB|BOT_KEY|portal/)
})

test('invalid or missing files never leak parse errors or fall through to a linked destination', (t) => {
  const f = fixture(t)
  const original = readFileSync(f.config)
  const info = inspect(f.config).info!
  assert.throws(() => readBounded(f.config, info, 1))
  writeFileSync(f.config, '{"owner":"CANARY"')
  assert.throws(() => readBounded(f.config, info, 4096))
  for (const bytes of [Buffer.from([0xff]), Buffer.from('{"secret":"CANARY"}'), Buffer.from('{')]) {
    writeFileSync(f.config, bytes)
    assert.deepEqual(readSettings(f.dir), { state: 'invalid' })
  }
  truncateSync(f.config, 8 * 1024 * 1024 + 1)
  assert.deepEqual(readSettings(f.dir), { state: 'limited' })
  rmSync(f.config)
  assert.deepEqual(readSettings(f.dir), { state: 'missing' })
  const external = join(f.base, 'other')
  writeFileSync(external, original)
  linkSync(external, f.config)
  assert.deepEqual(readSettings(f.dir), { state: 'unsafe' })
  rmSync(f.config)
  symlinkSync(external, f.config)
  assert.deepEqual(readSettings(f.dir), { state: 'unsafe' })
  const alias = join(f.base, 'linked')
  symlinkSync(f.dir, alias, 'dir')
  assert.throws(() => localDirectory(alias))
  assert.throws(() => storage(alias))
})

test('excess credential references stop metadata lookups without suggesting complete coverage', (t) => {
  const f = fixture(t)
  const settings = JSON.parse(readFileSync(f.config, 'utf8'))
  settings.users.push(
    ...Array.from({ length: 4096 }, (_, i) => ({ id: 'user' + i, key: 'CANARY_' + i })),
  )
  writeFileSync(f.config, JSON.stringify(settings))
  const s = readSettings(f.dir)
  assert.ok(s.state === 'ready')
  assert.deepEqual(s.references, { state: 'limited' })
})

test('linked credentials and data directories are never traversed', (t) => {
  const f = fixture(t)
  for (const folder of [f.data, f.secrets]) {
    renameSync(folder, folder + '-other')
    symlinkSync(folder + '-other', folder, 'dir')
  }
  const disk = storage(f.dir)
  assert.equal(disk.data, 'unsafe')
  assert.equal(disk.database, 'unsafe')
  assert.equal(disk.credentials, 'unsafe')
  assert.equal(disk.available, 'unknown')
  const s = readSettings(f.dir)
  assert.ok(s.state === 'ready' && s.references.state === 'checked')
  assert.equal(s.references.total, s.references.unsafe)
})
