import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('SDK acceptance rehearses a new read-only project without contacting vendors or inheriting an actual repository', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vo-synthetic-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const content = 'PRIVATE_WORKSPACE_SENTINEL'
  const sentinel = join(root, 'source.txt')
  writeFileSync(sentinel, content)
  function run(...args: string[]) {
    const child = spawnSync(
      process.execPath,
      [
        '--disable-warning=ExperimentalWarning',
        '--experimental-strip-types',
        'scripts/sdk-lab.ts',
        ...args,
      ],
      {
        encoding: 'utf8',
        timeout: 25_000,
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          HOME: root,
          TMPDIR: root,
          TEMP: root,
          TMP: root,
          VIBEONE_REPOSITORY: root,
          VIBEONE_ORIGIN: 'https://declined.invalid',
          VIBEONE_CHECKOUTS: join(root, 'not-used'),
          VIBEONE_RUNNER_TOKEN: content,
          VIBEONE_TRIAL_CODEX_KEY_FILE: join(root, 'not-a-key'),
          OPENAI_API_KEY: content,
          ANTHROPIC_API_KEY: content,
        },
      },
    )
    assert.ok(!child.error)
    assert.ok(!(child.stdout + child.stderr).includes(root))
    assert.doesNotMatch(
      child.stdout + child.stderr,
      /PRIVATE_WORKSPACE_SENTINEL|declined\.invalid|vo-sdk-trial-|VO[a-f0-9]{24}|scenario\.txt/,
    )
    assert.deepEqual(
      readdirSync(root).filter((f) => f.startsWith('vo-sdk-trial-') || f === 'not-used'),
      [],
    )
    assert.equal(readFileSync(sentinel, 'utf8'), content)
    return child
  }
  for (const engine of ['codex', 'claude']) {
    const trial = run('--engine', engine)
    assert.equal(trial.status, 0, trial.stderr)
    const receipt = JSON.parse(trial.stdout)
    assert.equal(receipt.engine, engine)
    assert.equal(receipt.mode, 'offline')
    assert.equal(receipt.readOnly, true)
    assert.equal(receipt.lease, 'verified')
    assert.equal(receipt.checkpoint, 'unchanged')
    assert.equal(receipt.provider, 'not-contacted')
    assert.equal(receipt.run, 'cancelled')
    assert.equal(receipt.usage, undefined)
    assert.equal(receipt.receiptAt, undefined)
    const noKey = run('--engine', engine, '--accept-billing', engine)
    assert.equal(noKey.status, 1)
    assert.equal(JSON.parse(noKey.stderr).error, 'credential_file')
    assert.equal(JSON.parse(noKey.stderr).provider, 'not-contacted')
  }
  const wrong = run('--engine', 'codex', '--accept-billing', 'claude')
  assert.equal(wrong.status, 1)
  assert.equal(JSON.parse(wrong.stderr).error, 'invalid_arguments')
  assert.equal(JSON.parse(wrong.stderr).provider, 'not-contacted')
})
