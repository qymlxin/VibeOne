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
  assert.equal(project.runnerPolicy!.monthlyStarts, 90)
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

test('activation and rollback protect future promotion checks and disclose the reviewed policy without query or chat contents', (t) => {
  const { write, dir, paths } = setup(t)
  const request = write(
    operation('quality', { requireRunnerTree: 'no' }),
    operation('http'),
    operation('http', { environment: 'stage', id: 'probe' }),
    operation('manual'),
    operation('webhook', { checks: 'api' }),
    operation('promotion'),
  )
  const preview = planChanges(dir, request)
  assert.deepEqual(preview.issues, [])
  assert.deepEqual(preview.policies.find((p) => p.key === 'environment/live')?.after, {
    delivery: 'webhook',
    production: true,
    checks: ['api'],
  })
  activateChanges(dir, request, preview.approval)
  const patch = operation('http', { url: 'https://next.example/ready' })
  patch.action = 'replace'
  const before = write(patch)
  const changed = planChanges(dir, before)
  assert.match(changed.previousDestinations[0]!.destination, /api.example/)
  assert.match(changed.destinations[0]!.destination, /next.example/)
  const result = activateChanges(dir, before, changed.approval)
  const store = new Store(join(paths.data, 'delivery.sqlite'))
  try {
    const bind = store.db.prepare(
      "INSERT INTO records(project,kind,id,version,updated,body) VALUES('ONE','requirement',?,1,'2026',?)",
    )
    for (const [i, state] of ['observing', 'promoted', 'rejected', 'closed'].entries()) {
      const build = { id: 'build' }
      bind.run(
        'ONE-' + (i + 1),
        JSON.stringify({
          stage: state === 'observing' ? 'observation' : 'release',
          build,
          releases: [
            {
              state,
              build,
              environment: 'stage',
              checks: ['probe'],
              promotion: { path: ['stage', 'live'] },
            },
          ],
        }),
      )
    }
  } finally {
    store.close()
  }
  const undo = planChanges(dir, { revision: result.history })
  assert.equal(undo.issues.length, 3)
  assert.throws(() => activateChanges(dir, { revision: result.history }, undo.approval), /ONE-1/)
  patch.values.url = 'https://third.example/ready'
  const redo = write(patch)
  assert.equal(planChanges(dir, redo).issues.length, 3)
  const privatePlan = planChanges(
    dir,
    write(operation('feishu'), operation('prometheus', { query: 'private_metric_expression' })),
  )
  assert.doesNotMatch(JSON.stringify(privatePlan), /chat1|chat2|private_metric_expression/)
  assert.deepEqual(privatePlan.issues, [])
})

test('resource edges survive preview, host activation and replacement and prevent dangling references', (t) => {
  const { write, dir, active } = setup(t)
  const request = write(
    operation('dependency'),
    ...['api', 'store', 'redis'].map((id) => operation('http', { id })),
  )
  const preview = planChanges(dir, request)
  const key = 'dependency/api'
  assert.deepEqual(preview.issues, [])
  assert.deepEqual(preview.policies.find((row) => row.key === key)?.after, {
    id: 'api',
    dependsOn: ['store', 'redis'],
  })
  activateChanges(dir, request, preview.approval)
  const read = () => active().projects[0]!
  const record = connectionInventory(read()).installed.find((r) => r.key === key)!
  assert.deepEqual(record.dependsOn, ['store', 'redis'])
  const remove = { action: 'remove' as const, key: 'resource/store', kind: 'http', values: {} }
  assert.match(planChanges(dir, write(remove)).issues.join(' '), /资源依赖 api 缺少 store/)
  const replace = { ...operation('dependency', { dependsOn: 'redis' }), action: 'replace' as const }
  const fix = write(remove, replace)
  activateChanges(dir, fix, planChanges(dir, fix).approval)
  assert.deepEqual(read().dependencies, [{ id: 'api', dependsOn: ['redis'] }])
  const unlink = write({ action: 'remove', kind: 'dependency', key, values: {} })
  activateChanges(dir, unlink, planChanges(dir, unlink).approval)
  assert.deepEqual(read().dependencies, [])
})

test('company draft destinations require exact approval, operator files and a fresh reference on replacement', (t) => {
  const { paths, dir, write, active } = setup(t)
  const url = 'https://draft.example/department/intake'
  const row = operation('bot', { provider: 'enterprise', url })
  assert.deepEqual(row.values, { provider: 'enterprise', url })
  for (const address of [
    'https://draft.example',
    'http://127.0.0.1/v1/draft',
    url + '?token=private',
    'https://name:pass@draft.example/path',
  ])
    assert.throws(() => operation('bot', { provider: 'enterprise', url: address }))
  const request = write(row)
  const first = planChanges(dir, request)
  assert.deepEqual(first.destinations, [{ key: 'bot', destination: url }])
  assert.equal(first.credentials[0]?.source, 'operator')
  assert.deepEqual(first.issues, [])
  const key = first.missing[0]!
  const secret = 'private-draft-only-token-'.repeat(2)
  writeFileSync(join(paths.secrets, key), secret, { mode: 0o600 })
  const activated = activateChanges(dir, request, first.approval)
  assert.deepEqual(active().projects[0]!.bot, { provider: 'enterprise', url, key })
  assert.ok(!JSON.stringify([first, activated]).includes(secret))
  const replacement = write({
    ...row,
    action: 'replace',
    values: { provider: 'enterprise', url: url + '-new' },
  })
  const next = planChanges(dir, replacement)
  assert.notEqual(next.missing[0], key)
  assert.deepEqual(next.previousDestinations, first.destinations)
  assert.throws(() => activateChanges(dir, replacement, first.approval), /approval/)
  assert.throws(() => activateChanges(dir, replacement, next.approval), /private/)
  const rollback = { revision: activated.history }
  const undo = planChanges(dir, rollback)
  activateChanges(dir, rollback, undo.approval)
  assert.equal(active().projects[0]!.bot, undefined)
})

test('offline activation reviews domain targets and policy changes, then rolls back without a new credential', (t) => {
  const { dir, active, write } = setup(t)
  const request = write(
    operation('tls'),
    operation('dns'),
    operation('monitor', { id: 'orders-tls' }),
    operation('monitor', { id: 'orders-dns' }),
  )
  const preview = planChanges(dir, request)
  assert.deepEqual(preview.credentials, [])
  assert.deepEqual(preview.issues, [])
  assert.deepEqual(
    preview.destinations.map((r) => r.destination),
    ['TLS orders.example:443', 'DNS A orders.example'],
  )
  assert.match(JSON.stringify(preview.policies), /"minDays":30/)
  assert.match(JSON.stringify(preview.policies), /"expectedCount":2/)
  assert.doesNotMatch(JSON.stringify(preview), /192\.0\.2/)
  activateChanges(dir, request, preview.approval)
  const current = () => active().projects[0]!
  assert.equal(current().monitors?.length, 2)
  const original = connectionInventory(current()).revision
  const change = write({
    ...operation('dns', { host: 'next.example', record: 'CNAME', expected: 'edge.example' }),
    action: 'replace',
  })
  const review = planChanges(dir, change)
  assert.equal(review.previousDestinations[0]?.destination, 'DNS A orders.example')
  assert.equal(review.destinations[0]?.destination, 'DNS CNAME next.example')
  assert.notDeepEqual(review.policies[0]?.before, review.policies[0]?.after)
  assert.throws(() => activateChanges(dir, change, preview.approval), /mismatch/)
  const result = activateChanges(dir, change, review.approval)
  assert.notEqual(connectionInventory(current()).revision, original)
  const rollback = { revision: result.history }
  activateChanges(dir, rollback, planChanges(dir, rollback).approval)
  assert.equal(connectionInventory(current()).revision, original)
})
