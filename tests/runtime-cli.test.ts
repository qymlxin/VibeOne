import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { acquireLease } from '../packages/contracts/lease.ts'
import { secrets } from './deployer-fixture.ts'
import { hostSpec, priorDigest } from './runtime-fixture.ts'
test('runtime command validates scoped credentials, renders without executing, and stages the CI digest', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vo-runtime-cli-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const run = (...args: string[]) =>
    execFileSync(
      process.execPath,
      ['--experimental-strip-types', 'apps/deployer/runtime/main.ts', ...args],
      { stdio: 'pipe', encoding: 'utf8' },
    ).trim()
  const { runtime, ...rest } = hostSpec
  const profile = {
    kind: 'docker',
    name: runtime.name,
    port: 9071,
    containerPort: 3000,
    repository: 'registry.example/test/orders',
  }
  writeFileSync(
    join(root, 'config.json'),
    JSON.stringify({ ...rest, package: runtime.package, profile }),
  )
  const target = JSON.parse(run('target', root))
  assert.equal(target.kind, profile.kind)
  assert.throws(() => run('check', root))
  mkdirSync(join(root, 'secrets'))
  const secret = secrets()
  for (const [key, value] of Object.entries({
    DEPLOY_SIGN: secret.signingKey,
    DEPLOY_RECEIPT: secret.receiptKey,
    RUNTIME_READ: secret.token,
  }))
    writeFileSync(join(root, 'secrets', key), value)
  const checked = run('check', root)
  assert.deepEqual(JSON.parse(checked).runtime, target)
  assert.ok(!checked.includes(secret.token))
  const rendered = JSON.parse(run('render', root, priorDigest))
  assert.deepEqual(rendered.slice(0, 3), ['docker', 'container', 'create'])
  const src = join(root, 'src'),
    layout = join(root, 'layout')
  mkdirSync(src)
  writeFileSync(join(src, 'file.txt'), 'data')
  const digest = run('pack', src, layout)
  assert.equal(run('stage', layout, root, digest), digest)
  assert.equal(readFileSync(join(root, 'releases', digest.slice(7), 'file.txt'), 'utf8'), 'data')
  const lock = join(root, 'lease')
  const one = acquireLease(lock)
  try {
    assert.throws(() => acquireLease(lock))
  } finally {
    one.close()
  }
  acquireLease(lock).close()
})
