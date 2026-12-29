import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { acquireLease } from '../packages/contracts/lease.ts'
import { resolveHost } from '../apps/deployer/runtime/profile.ts'
import { Journal } from '../apps/deployer/journal.ts'
import { hash } from '../apps/deployer/runtime/bundles.ts'
import { secrets } from './deployer-fixture.ts'
import { hostSpec, hostJob, priorDigest, nextDigest } from './runtime-fixture.ts'

test('operator commands require a valid attempt, private configuration and exclusive local lease', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vo-gateways-rescue-cli-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const { runtime, ...service } = hostSpec
  const raw = {
    ...service,
    package: runtime.package,
    profile: {
      kind: 'podman',
      name: 'orders',
      repository: 'registry.example/team/orders',
      port: 8067,
      containerPort: 8080,
    },
  }
  writeFileSync(join(root, 'config.json'), JSON.stringify(raw))
  const secret = secrets()
  mkdirSync(join(root, 'secrets'))
  for (const [file, value] of Object.entries({
    DEPLOY_SIGN: secret.signingKey,
    DEPLOY_RECEIPT: secret.receiptKey,
    RUNTIME_READ: secret.token,
  }))
    writeFileSync(join(root, 'secrets', file), value, { mode: 0o600 })
  const data = join(root, 'data')
  mkdirSync(data)
  const { spec } = resolveHost(raw)
  const journal = new Journal(join(data, 'attempts.sqlite'), spec)
  const job = { ...hostJob(), runtime: spec.runtime }
  const attempt = job.attempt
  const issued = journal.move(journal.reserve(job).entry, {
    state: 'applying',
    host: { identity: hash('first'), previous: priorDigest, next: nextDigest },
  })
  const staged = journal.checkpoint(issued, 'staged', hash('second'))
  journal.close()
  const command = (op: string, ...args: string[]) => {
    const result = spawnSync(
      process.execPath,
      ['--experimental-strip-types', 'apps/deployer/runtime/main.ts', op, root, ...args],
      { encoding: 'utf8', env: { PATH: '' }, timeout: 8000 },
    )
    assert.ifError(result.error)
    for (const value of Object.values(secret))
      assert.ok(!(result.stdout + result.stderr).includes(value))
    return result
  }
  const approval = '--approve=' + hash('unreviewed')
  const lease = acquireLease(join(data, 'receiver.lock.sqlite'))
  try {
    assert.equal(command('status', attempt).status, 0)
    for (const result of [command('reconcile', attempt), command('restore', attempt, approval)]) {
      assert.equal(result.status, 1)
      assert.equal(result.stdout, '')
    }
  } finally {
    lease.close()
  }
  for (const result of [
    command('restore', attempt),
    command('restore', attempt, '--verified-unchanged'),
    command('restore', attempt, approval, '--other'),
    command('reconcile', attempt, approval),
    command('reconcile', '--malformed'),
    command('reconcile', randomUUID()),
  ]) {
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
  }
  const blocked = command('reconcile', attempt)
  assert.equal(blocked.status, 1)
  const evidence = JSON.parse(blocked.stdout)
  assert.equal(evidence.decision.action, 'manual-review')
  assert.ok(!('approval' in evidence))
  const refused = command('restore', attempt, approval)
  assert.equal(refused.status, 1)
  assert.match(refused.stderr, /reconcile again/)
  assert.deepEqual(JSON.parse(command('status', attempt).stdout).container, staged.host!.container)
})
