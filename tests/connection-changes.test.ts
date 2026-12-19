import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  statSync,
} from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { initialize, fromFile } from '../apps/server/instance.ts'
import { acquireLease } from '../packages/contracts/lease.ts'
import { Store } from '../apps/server/store.ts'
import { makePlan, type Draft } from '../packages/contracts/connections.ts'
import { connectionInventory } from '../apps/server/connections.ts'
import { operation } from './connections-fixture.ts'
import { planChanges, activateChanges, history } from '../scripts/connection-changes.ts'
import { instanceData } from '../scripts/instance-files.ts'

function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'vo-connections-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'company')
  const paths = initialize({ directory: dir, project: 'ONE', name: 'Company', owner: 'Owner' })
  const file = join(root, 'plan.json')
  const active = () => fromFile(paths.config, paths.secrets)
  const write = (...ops: Draft[]) => {
    const plan = makePlan(connectionInventory(active().projects[0]!), ops)
    writeFileSync(file, JSON.stringify(plan))
    return { from: file }
  }
  const run = (...args: string[]) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        ['--experimental-strip-types', 'scripts/connections.ts', '--dir', dir, ...args],
        { encoding: 'utf8', stdio: 'pipe' },
      ),
    )
  return { paths, dir, active, write, file, run, root }
}
test('offline activation checks exact approval, credential files and writer ownership before replacing settings', (t) => {
  const { paths, dir, active, write } = setup(t)
  const original = readFileSync(paths.config, 'utf8')
  const request = write(operation('feishu'), operation('runner'), operation('gitlab'))
  const preview = planChanges(dir, request)
  assert.equal(readFileSync(paths.config, 'utf8'), original)
  assert.deepEqual(readdirSync(paths.secrets), ['VIBEONE_OWNER_KEY'])
  assert.equal(preview.missing.length, 1)
  assert.throws(() => activateChanges(dir, request, 'changed'), /mismatch/)
  assert.throws(() => activateChanges(dir, request, preview.approval), /private files/)
  const marker = 'private-integration-credential'
  const secret = join(paths.secrets, preview.missing[0]!)
  writeFileSync(secret, marker, { mode: 0o600 })
  const lease = acquireLease(join(paths.data, 'service.lock.sqlite'))
  try {
    assert.throws(() => activateChanges(dir, request, preview.approval), /Stop/)
  } finally {
    lease.close()
  }
  assert.equal(readFileSync(paths.config, 'utf8'), original)
  const result = activateChanges(dir, request, preview.approval)
  assert.equal(result.generated.length, 2)
  const current = active()
  const project = current.projects[0]!
  assert.equal(current.secret(project.feishu!.secret), marker)
  assert.match(current.secret(project.gitlab!.secret), /^whsec_/)
  assert.equal(project.runnerPolicy!.dailyStarts, 10)
  assert.equal(history(dir)[0]?.matchesCurrent, true)
  assert.throws(() => activateChanges(dir, request, preview.approval), /版次/)
  const stored = readFileSync(join(dir, 'connection-history', result.history + '.json'), 'utf8')
  assert.ok(![stored, JSON.stringify(result), JSON.stringify(preview)].join('').includes(marker))
  assert.ok(!stored.includes(current.secret('VIBEONE_OWNER_KEY')))
  if (process.platform !== 'win32') {
    assert.equal(statSync(paths.config).mode & 0o777, 0o600)
    for (const ref of result.generated)
      assert.equal(statSync(join(paths.secrets, ref)).mode & 0o777, 0o600)
  }
  const data = instanceData(dir).settings
  data.projects.push({
    ...data.projects[0]!,
    id: 'TWO',
    name: 'Keep this',
    feishu: undefined,
    gitlab: undefined,
    runnerKey: undefined,
    runnerPolicy: undefined,
  })
  data.users.push({ id: 'another', key: 'ANOTHER_OWNER' })
  writeFileSync(join(paths.secrets, 'ANOTHER_OWNER'), 'another-private-user-credential'.repeat(3))
  data.projects[0]!.members.push({ id: 'another', roles: ['reviewer'], name: 'Independent' })
  writeFileSync(paths.config, JSON.stringify(data))
  const back = { revision: result.history },
    review = planChanges(dir, back)
  assert.throws(() => activateChanges(dir, back, preview.approval), /mismatch/)
  activateChanges(dir, back, review.approval)
  assert.equal(active().projects[0]?.feishu, undefined)
  assert.equal(active().projects[0]?.members.length, 2)
  assert.equal(active().projects[1]?.name, 'Keep this')
  assert.equal(readFileSync(secret, 'utf8'), marker)
  assert.throws(() => planChanges(dir, back), /differs/)
  const renewed = planChanges(dir, request)
  assert.notEqual(renewed.approval, preview.approval)
  assert.ok(!renewed.credentials.some((c) => result.generated.includes(c.name)))
})
test('pending work blocks affected settings, unrelated edits remain available, damaged history fails closed', (t) => {
  const { dir, paths, write } = setup(t)
  const store = new Store(join(paths.data, 'delivery.sqlite'))
  store.db
    .prepare(
      "INSERT INTO records(project,kind,id,version,updated,body) VALUES('ONE','run','r',1,'2026',?)",
    )
    .run(JSON.stringify({ status: 'running' }))
  store.db
    .prepare(
      "INSERT INTO records(project,kind,id,version,updated,body) VALUES('ONE','requirement','ONE-1',1,'2026',?)",
    )
    .run(
      JSON.stringify({
        stage: 'observation',
        releases: [{ state: 'observing', environment: 'live', checks: ['api'] }],
      }),
    )
  store.close()
  const request = write(operation('runner'), operation('http'))
  const blocked = planChanges(dir, request)
  assert.equal(blocked.issues.length, 2)
  assert.throws(() => activateChanges(dir, request, blocked.approval), /coding runs/)
  const safe = write(operation('metrics'))
  const applied = activateChanges(dir, safe, planChanges(dir, safe).approval)
  writeFileSync(join(dir, 'connection-history', applied.history + '.json'), '{}')
  assert.throws(() => history(dir), /integrity/)
})
test('CLI supports review, activation and rollback without raw settings and rejects links for new credentials', (t) => {
  const { paths, dir, root, write, file, run } = setup(t)
  const request = write(operation('bot'))
  const review = planChanges(dir, request)
  const external = join(root, 'external')
  writeFileSync(external, 'private-preserved-value')
  symlinkSync(external, join(paths.secrets, review.missing[0]!))
  assert.throws(() => activateChanges(dir, request, review.approval), /private file/)
  write(operation('github'))
  const before = run('inventory', '--project', 'ONE')
  const plan = run('plan', '--from', file)
  const changed = run('apply', '--from', file, '--confirm', plan.approval)
  assert.equal(run('history')[0].id, changed.history)
  const back = run('rollback', '--revision', changed.history)
  run('rollback', '--revision', changed.history, '--confirm', back.approval)
  assert.deepEqual(run('inventory', '--project', 'ONE'), before)
})
