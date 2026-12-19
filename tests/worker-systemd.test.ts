import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  readFileSync,
  writeFileSync,
  mkdtempSync,
  rmSync,
  statSync,
  existsSync,
  readdirSync,
  symlinkSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { readPlan } from '../apps/runner/plan.ts'

const base = {
  format: 'io.vibeone.worker.v1',
  origin: 'https://delivery.example.com:9443',
  project: 'SHOP',
  engines: ['codex'],
  readOnly: true,
  demo: false,
}
function lab(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'unit-lab-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const input = join(root, 'private-review.json')
  const dir = join(root, 'service')
  const choose = (patch = {}) => writeFileSync(input, JSON.stringify({ ...base, ...patch }))
  choose()
  const run = (values: Record<string, string> = {}, ...extra: string[]) => {
    const args = Object.entries({
      from: input,
      dir,
      origin: base.origin,
      project: base.project,
      engines: 'codex',
      access: 'read-only',
      ...values,
    }).flatMap(([k, v]) => ['--' + k, v])
    const res = spawnSync(
      process.execPath,
      ['--experimental-strip-types', 'scripts/worker-systemd.ts', ...args, ...extra],
      {
        env: {
          ...process.env,
          OPENAI_API_KEY: 'marker-never-copy',
          ANTHROPIC_API_KEY: 'marker-never-copy',
          VIBEONE_RUNNER_TOKEN: 'marker-never-copy',
        },
        encoding: 'utf8',
        timeout: 15000,
      },
    )
    assert.doesNotMatch(
      res.stdout + res.stderr,
      /marker-never-copy|unit-lab-|private-review|delivery\.example|private-sample/,
    )
    return res
  }
  const file = (name: string) => join(dir, name)
  const unit = (mode = '') => readFileSync(file('vibeone-worker' + mode + '.service'), 'utf8')
  return { dir, input, choose, run, file, unit }
}
test('the worker service output is private and creates no boot action for either preflight', (t) => {
  const { dir, file, unit, run } = lab(t)
  const first = run()
  assert.equal(first.status, 0, first.stderr)
  const summary = JSON.parse(first.stdout)
  assert.equal(summary.installed, false)
  assert.equal(summary.started, false)
  assert.deepEqual(summary.engines, ['codex'])
  assert.deepEqual(readdirSync(dir).sort(), [
    'vibeone-worker-check.service',
    'vibeone-worker-probe.service',
    'vibeone-worker.service',
    'worker.json',
  ])
  const raw = readFileSync(file('worker.json'))
  const digest = createHash('sha256').update(raw).digest('hex')
  assert.equal(summary.planSha256, digest)
  assert.deepEqual(readPlan(file('worker.json'), digest), base)
  if (process.platform !== 'win32') {
    assert.equal(statSync(dir).mode & 0o077, 0)
    for (const f of readdirSync(dir)) assert.equal(statSync(file(f)).mode & 0o077, 0)
  }
  for (const mode of ['-check', '-probe', '']) {
    const body = unit(mode)
    assert.match(body, /^User=vibeone-worker$/m)
    assert.match(body, /^ProtectSystem=strict$/m)
    assert.match(body, /^Restart=no$/m)
    assert.match(body, /^Environment=OPENAI_API_KEY_FILE=%d\/codex$/m)
    assert.match(body, /^Environment=VIBEONE_SHARE_DIFF=0$/m)
    assert.match(body, /^LoadCredential=runner:\/etc\/vibeone-worker\/secrets\/runner$/m)
    assert.doesNotMatch(
      body,
      /LoadCredential=claude|marker-never-copy|Environment=NODE_EXTRA_CA_CERTS=|apiKey=|\/bin\/sh|ExecStartPre=/,
    )
    assert.equal(body.split('\n').filter((line) => line.startsWith('ExecStart=')).length, 1)
    assert.ok(body.includes('--plan-sha256 ' + digest + '\n'))
    assert.equal(body.includes('[Install]'), !mode)
    assert.equal(body.includes('Type=oneshot'), !!mode)
    assert.equal(body.includes('PrivateNetwork=yes'), mode === '-check')
    assert.equal(body.includes(' --check '), mode === '-check')
    assert.equal(body.includes(' --probe '), mode === '-probe')
  }
  assert.equal(run().status, 1)
  assert.equal(readFileSync(file('worker.json')).compare(raw), 0)
})
test('explicit host choices survive normalization and load only selected credentials', (t) => {
  const { choose, file, run, unit } = lab(t)
  choose({ engines: ['codex', 'claude'], readOnly: false })
  const result = run(
    { engines: 'claude,codex', access: 'workspace-write' },
    '--private-ca',
    '--system-node',
    '--share-diff',
  )
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(readPlan(file('worker.json')).engines, ['claude', 'codex'])
  assert.match(unit(), /^ExecStart=\/usr\/bin\/node /m)
  assert.equal(unit().match(/^LoadCredential=/gm)?.length, 3)
  assert.match(unit(), /^Environment=ANTHROPIC_API_KEY_FILE=%d\/claude$/m)
  assert.match(unit(), /^Environment=VIBEONE_SHARE_DIFF=1$/m)
  assert.match(
    unit('-probe'),
    /^Environment=NODE_EXTRA_CA_CERTS=\/etc\/vibeone-worker\/platform-ca.pem$/m,
  )
  assert.doesNotMatch(unit('-check'), /^Environment=NODE_EXTRA_CA_CERTS=/m)
  assert.equal(readPlan(file('worker.json')).readOnly, false)
})
test('service generation rejects ambiguity, demo input, bad origins or unapproved SDKs before creating files', (t) => {
  const { dir, run, choose, input } = lab(t)
  const invalid: Record<string, string>[] = [
    { project: 'MORE' },
    { origin: 'https://localhost' },
    { access: 'workspace-write' },
    { engines: 'codex,claude' },
    { engines: 'claude' },
    { engines: 'codex,codex' },
    { engines: 'codex\nExecStart=private-sample' },
    { token: 'private-sample' },
  ]
  for (const values of invalid) {
    assert.equal(run(values).status, 1)
  }
  assert.equal(run({}, '--access', 'read-only').status, 1)
  assert.equal(run({}, '--share-diff', '--share-diff').status, 1)
  for (const origin of [
    'http://localhost',
    'https://%d.example',
    'https://private-sample@service.test',
    'https://site/\nUser=other',
    'https://site/?foo=bar',
  ]) {
    choose({ origin })
    assert.equal(run({ origin }).status, 1)
  }
  for (const patch of [
    { demo: true },
    { engines: ['other'] },
    { command: 'private-sample' },
    { readOnly: false },
    { engines: ['codex', 'codex'] },
  ]) {
    choose(patch)
    assert.equal(run().status, 1)
  }
  choose()
  symlinkSync(input, input + '.link')
  assert.equal(run({ from: input + '.link' }).status, 1)
  assert.equal(existsSync(dir), false)
})
