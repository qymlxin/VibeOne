import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, statSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fromFile, initialize, inventory } from '../apps/server/instance.ts'

test('initialization makes a new private instance without logging secrets or overwriting it', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vibe-bootstrap-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const parameters = {
    directory: join(root, 'corp'),
    project: 'MY',
    name: '演练',
    owner: '负责人',
    intake: true,
    alerts: true,
    metrics: true,
    runner: true,
  }
  const paths = initialize(parameters)
  const config = fromFile(paths.config, paths.secrets)
  const summary = inventory(config)
  assert.equal(summary.accounts, 1)
  assert.equal(summary.projects[0]?.cloudEvents, true)
  const original = config.secret('VIBEONE_OWNER_KEY')
  const keys = readdirSync(paths.secrets)
  assert.equal(keys.length, 5)
  assert.equal(summary.projects[0]?.metrics, true)
  assert.equal(new Set(keys.map((k) => config.secret(k))).size, 5)
  assert.equal(JSON.stringify({ ...summary, config }).includes(original), false)
  assert.equal(readFileSync(paths.config, 'utf8').includes(original), false)
  if (process.platform !== 'win32') {
    for (const path of [
      paths.dir,
      paths.config,
      paths.data,
      paths.secrets,
      ...keys.map((k) => join(paths.secrets, k)),
    ]) {
      assert.equal(statSync(path).mode & 0o077, 0)
    }
  }
  assert.throws(() => initialize(parameters), /EEXIST/)
  assert.equal(fromFile(paths.config, paths.secrets).secret('VIBEONE_OWNER_KEY'), original)
  rmSync(join(paths.secrets, 'VIBEONE_INTAKE_KEY'))
  assert.throws(() => fromFile(paths.config, paths.secrets), /VIBEONE_INTAKE_KEY/)
  writeFileSync(paths.config, 'bad-json ' + original)
  assert.throws(() => fromFile(paths.config, paths.secrets), /Invalid JSON/)
})

test('optional machine credentials remain off by default and validation precedes filesystem writes', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vibe-bootstrap-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const parameters = { directory: join(root, 'default'), project: 'VO', name: 'Test', owner: 'Ops' }
  assert.throws(() => initialize({ ...parameters, project: 'lowercase' }))
  assert.deepEqual(readdirSync(root), [])
  const paths = initialize(parameters)
  assert.deepEqual(readdirSync(paths.secrets), ['VIBEONE_OWNER_KEY'])
})
