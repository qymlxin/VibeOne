import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs'
import { initialize } from '../apps/server/instance.ts'
import { Store } from '../apps/server/store.ts'
import { reportFormat, reportLimit } from '../scripts/support-report.ts'

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'vo-intake-support-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const f = initialize({
    directory: join(root, 'CANARY_company'),
    project: 'CANARY',
    name: 'Private Project',
    owner: 'Private Owner',
  })
  const transfer = join(root, 'CANARY_transfer')
  mkdirSync(transfer, { mode: 0o700 })
  return { ...f, root, transfer, file: join(transfer, 'CANARY_report.json') }
}

function invoke(expected: number, ...args: string[]) {
  const script = fileURLToPath(new URL('../scripts/support.ts', import.meta.url))
  const outcome = spawnSync(
    process.execPath,
    ['--disable-warning=ExperimentalWarning', '--experimental-strip-types', script, ...args],
    {
      encoding: 'utf8',
      env: { ...process.env, VIBEONE_OWNER_KEY: 'CANARY_environment_value' },
      timeout: 20000,
      maxBuffer: reportLimit,
    },
  )
  assert.equal(outcome.error, undefined)
  assert.equal(outcome.status, expected, outcome.stderr)
  assert.doesNotMatch(outcome.stdout + outcome.stderr, /CANARY|Private|vo-intake|node:|ZodError/)
  if (expected) {
    assert.equal(outcome.stdout, '')
    assert.match(outcome.stderr, /^Expected |^Cannot /)
    return
  }
  assert.equal(outcome.stderr, '')
  return JSON.parse(outcome.stdout)
}

test('a report collected during service use can be checked independently with or without a pin', (t) => {
  const f = fixture(t)
  const secret = readFileSync(join(f.secrets, 'VIBEONE_OWNER_KEY'), 'utf8').trim()
  const store = new Store(join(f.data, 'delivery.sqlite'))
  try {
    store.db
      .prepare(
        "INSERT INTO audit(project,type,subject,at,note,actor) VALUES('CANARY','event','CANARY_user',?,'Private Note','Private Name')",
      )
      .run(new Date().toISOString())
    const summary = invoke(0, 'collect', '--dir', f.dir, '--to', f.file)
    const bytes = readFileSync(f.file)
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    assert.deepEqual(summary, {
      format: reportFormat,
      bytes: bytes.length,
      sha256,
      configuration: 'ready',
      database: 'ready',
    })
    assert.deepEqual(readdirSync(f.transfer), ['CANARY_report.json'])
    if (process.platform !== 'win32') assert.equal(statSync(f.file).mode & 0o777, 0o600)
    assert.ok(bytes.length <= reportLimit)
    assert.equal(bytes.includes(secret), false)
    assert.doesNotMatch(
      bytes.toString(),
      /CANARY|Private|VIBEONE_OWNER_KEY|vo-intake|project\.json|delivery\.sqlite/,
    )
    assert.equal(JSON.parse(bytes.toString()).report.database.audit.events, 1)
    invoke(1, 'collect', '--dir', f.dir, '--to', f.file)
    assert.deepEqual(readFileSync(f.file), bytes)
  } finally {
    store.close()
  }
  rmSync(f.dir, { recursive: true })
  const summary = invoke(0, 'verify', '--from', f.file)
  assert.deepEqual(invoke(0, 'verify', '--from', f.file, '--sha256', summary.sha256), summary)
  invoke(1, 'verify', '--from', f.file, '--sha256', 'a'.repeat(64))
  const edited = JSON.parse(readFileSync(f.file, 'utf8'))
  edited.report.database.audit.events++
  writeFileSync(f.file, JSON.stringify(edited, null, 2) + '\n')
  invoke(1, 'verify', '--from', f.file)
  edited.report.database.debug = 'CANARY_secret_debug'
  edited.contentSha256 = createHash('sha256').update(JSON.stringify(edited.report)).digest('hex')
  writeFileSync(f.file, JSON.stringify(edited, null, 2) + '\n')
  invoke(1, 'verify', '--from', f.file)
})

test('missing or invalid settings produce a safe partial report without creating instance files', (t) => {
  const f = fixture(t)
  writeFileSync(f.config, '{"key":"CANARY_SECRET"')
  rmSync(f.data, { recursive: true })
  const before = readdirSync(f.dir)
  const summary = invoke(0, 'collect', '--dir', f.dir, '--to', f.file)
  assert.equal(summary.configuration, 'invalid')
  assert.equal(summary.database, 'missing')
  assert.deepEqual(readdirSync(f.dir), before)
  assert.doesNotMatch(readFileSync(f.file, 'utf8'), /CANARY/)
  assert.deepEqual(invoke(0, 'verify', '--from', f.file), summary)
})

test('collection rejects destinations inside the instance, linked directories and misplaced or repeated arguments', (t) => {
  const f = fixture(t)
  const alias = join(f.root, 'CANARY_alias')
  symlinkSync(f.dir, alias, 'dir')
  const before = readdirSync(f.dir)
  const collect = ['collect', '--dir', f.dir]
  for (const args of [
    [...collect, '--to', join(f.dir, 'bad.json')],
    [...collect, '--to', join(alias, 'data', 'bad.json')],
    ['collect', '--dir', alias, '--to', f.file],
    [...collect, '--to', f.file, '--to', f.file],
    [...collect, '--to', f.file, '--sha256', 'CANARY'],
    [...collect, '--to', f.file, '--from', f.file],
    [...collect, '--to', ' '],
    [...collect, '--to', f.file, '--unknown', 'CANARY'],
    ['collect', '--dir', f.config, '--to', f.file],
    ['verify', '--from', f.config, '--dir', f.dir],
    ['verify', '--from', f.file, '--from', f.file],
    ['verify', '--from', f.file, '--sha256', ''],
    ['other', 'CANARY'],
  ])
    invoke(1, ...args)
  assert.deepEqual(readdirSync(f.dir), before)
  assert.deepEqual(readdirSync(f.data), [])
  assert.deepEqual(readdirSync(f.transfer), [])
})

test('verification rejects linked, publicly readable or oversized files', (t) => {
  const f = fixture(t)
  invoke(0, 'collect', '--dir', f.dir, '--to', f.file)
  const alias = join(f.transfer, 'CANARY_link')
  symlinkSync(f.file, alias)
  invoke(1, 'verify', '--from', alias)
  invoke(1, 'collect', '--dir', f.dir, '--to', alias)
  rmSync(alias)
  linkSync(f.file, alias)
  invoke(1, 'verify', '--from', f.file)
  rmSync(alias)
  if (process.platform !== 'win32') {
    chmodSync(f.file, 0o644)
    invoke(1, 'verify', '--from', f.file)
    chmodSync(f.file, 0o600)
  }
  truncateSync(f.file, reportLimit + 1)
  invoke(1, 'verify', '--from', f.file)
})
