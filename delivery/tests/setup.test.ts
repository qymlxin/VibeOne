import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { files, fromFile, initializeFromTemplate, planInstance } from '../apps/server/instance.ts'
import { createServer } from '../apps/server/server.ts'
import { Store } from '../apps/server/store.ts'
import { memberRef, setupTemplate, serviceRefs } from '../packages/contracts/setup.ts'

const fixture = setupTemplate.parse(
  JSON.parse(
    readFileSync(new URL('../deploy/examples/company.setup.json', import.meta.url), 'utf8'),
  ),
)
function rehearsal(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'company-new-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const script = fileURLToPath(new URL('../scripts/instance.ts', import.meta.url))
  const input = join(root, 'setup.json')
  writeFileSync(input, JSON.stringify(fixture))
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ['--experimental-strip-types', script, ...args], {
      cwd: root,
      env: { VIBEONE_CONFIG: 'missing-config.json' },
      encoding: 'utf8',
    })
  return { root, input, run }
}

test('offline plan matches actual team and never transfers credentials between installations', (t) => {
  const { root, input, run } = rehearsal(t)
  const plan = run('plan', '--from', input)
  assert.equal(plan.status, 0, plan.stderr)
  assert.deepEqual(readdirSync(root), ['setup.json'])
  const projected = JSON.parse(plan.stdout)
  assert.deepEqual(projected, JSON.parse(JSON.stringify(planInstance(fixture))))
  assert.equal(projected.credentialFiles.length, 11)
  assert.ok(!plan.stdout.includes('preview-only'))
  const seen = new Set<string>()
  for (const instance of ['first', 'second']) {
    const path = files(join(root, instance))
    const args = ['init', '--from', input, '--dir', path.dir]
    const result = run(...args)
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(JSON.parse(readFileSync(path.config, 'utf8')), projected.settings)
    const configuration = fromFile(path.config, path.secrets)
    assert.deepEqual(readdirSync(path.secrets).sort(), projected.credentialFiles.sort())
    for (const name of projected.credentialFiles) {
      const value = configuration.secret(name)
      assert.equal(value.length, 43)
      assert.ok(!seen.has(value))
      seen.add(value)
      assert.ok(
        !(plan.stdout + result.stdout + result.stderr + JSON.stringify(configuration)).includes(
          value,
        ),
      )
      if (process.platform !== 'win32')
        assert.equal(statSync(join(path.secrets, name)).mode & 0o077, 0)
    }
    assert.equal(run('check', '--dir', path.dir).status, 0)
    assert.match(run(...args).stderr, /Destination exists/)
    assert.equal(
      fromFile(path.config, path.secrets).secret('VIBEONE_OWNER_KEY'),
      configuration.secret('VIBEONE_OWNER_KEY'),
    )
  }
  assert.equal(seen.size, 22)
})

test('invalid input, reserved actors, mixed modes and credentials never produce a partial project', (t) => {
  const { root, input, run } = rehearsal(t)
  const target = join(root, 'should-not-exist')
  const { members, services } = fixture
  for (const change of [
    { project: 'A/../../other' },
    { format: 'next' },
    { name: ' ' },
    { destination: 'another' },
    { members: [] },
    { members: [...members, members[0]] },
    { members: members.filter((m) => m.role !== 'admin') },
    { members: members.filter((m) => m.role !== 'reviewer') },
    ...[
      'pipeline',
      'alertmanager',
      'system-runner',
      'recovery',
      'channel-manual',
      'a/b',
      '_bad',
      'UPPER',
    ].map((id) => ({ members: [...members, { id, role: 'viewer', name: 'invalid' }] })),
    ...[
      'http://example.org',
      'https://user:pass@stage.example/ready',
      'https://stage.example/ready?token=private',
      'https://stage.example/path#secret',
    ].map((stage) => ({ services: { ...services, stage } })),
    { services: { ...services, github: '../other' } },
    { services: { ...services, apiKey: 'never' } },
    { services: { ...services, production: true } },
  ]) {
    assert.throws(() => initializeFromTemplate(target, { ...fixture, ...change }), /Invalid setup/)
  }
  const base = ['--from', input]
  for (const args of [
    ['init', ...base],
    ['init', ...base, '--dir', target, '--project', 'SHOP'],
    ['check', ...base],
    ['plan', ...base, '--dir', target],
    ['plan', ...base, ...base],
  ]) {
    assert.notEqual(run(...args).status, 0)
  }
  for (const data of [
    'invalid PRIVATE',
    JSON.stringify({ ...fixture, token: 'PRIVATE' }),
    'PRIVATE'.repeat(10000),
  ]) {
    writeFileSync(input, data)
    const result = run('init', ...base, '--dir', target)
    assert.notEqual(result.status, 0)
    assert.doesNotMatch(result.stdout + result.stderr, /PRIVATE/)
  }
  assert.deepEqual(readdirSync(root), ['setup.json'])
})

test('template roles work in the actual project, each key has a separate scope', async (t) => {
  const { root } = rehearsal(t)
  const target = initializeFromTemplate(join(root, 'pilot'), fixture)
  const config = fromFile(target.config, target.secrets)
  const store = new Store(':memory:')
  const host = 'pilot.example'
  const app = await createServer({ store, config, origin: 'https://' + host })
  try {
    const prefix = '/api/projects/SHOP'
    const call = (ref: string, path: string, payload?: Record<string, unknown>) =>
      app.inject({
        method: payload ? 'POST' : 'GET',
        url: path,
        headers: {
          host,
          authorization: 'Bearer ' + config.secret(ref),
          'idempotency-key': randomUUID(),
        },
        payload,
      })
    for (const member of fixture.members) {
      const response = await call(memberRef(member.id), prefix + '/workspace')
      assert.equal(response.statusCode, 200)
      const view = response.json()
      assert.equal(view.member.id, member.id)
      assert.deepEqual(view.member.roles, [member.role])
      assert.equal(view.requirePrototype, true)
      assert.equal(view.separateReviews, true)
      assert.equal(view.environments[0].production, false)
      assert.equal(view.environments[0].delivery, 'manual')
      assert.equal(view.resources[0].owner, 'operator')
      assert.ok(!response.body.includes(fixture.services.stage!))
    }
    const data = { type: 'intake.add', text: '试点' }
    for (const ref of Object.values(serviceRefs))
      assert.equal((await call(ref, prefix + '/workspace')).statusCode, 401)
    assert.equal((await call(memberRef('viewer'), prefix + '/commands', data)).statusCode, 403)
    assert.equal((await call(memberRef('product'), prefix + '/commands', data)).statusCode, 200)
  } finally {
    await app.close()
    store.close()
  }
})
