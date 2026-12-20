import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  chmodSync,
  linkSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  unlinkSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { selectTrial, trialKey } from '../scripts/sdk-trial-access.ts'

test('only an explicit matching single provider can request a billed acceptance run', () => {
  for (const engine of ['codex', 'claude'] as const) {
    const choice = ['--engine', engine]
    const offline = selectTrial(choice)
    assert.equal(offline.billed, false)
    assert.equal(
      trialKey(
        offline,
        new Proxy(
          {},
          {
            get() {
              throw Error('unexpected environment access')
            },
          },
        ),
      ),
      undefined,
    )
    const paid = selectTrial([...choice, '--accept-billing', engine])
    assert.equal(paid.billed, true)
    assert.equal(paid.engine, engine)
    assert.equal(paid.source, 'VIBEONE_TRIAL_' + engine.toUpperCase() + '_KEY_FILE')
    assert.throws(() =>
      trialKey(paid, { ANTHROPIC_API_KEY: 'other-key', OPENAI_API_KEY: 'other-key' }),
    )
    for (const args of [
      [],
      ['--engine', 'model'],
      ['--engine=' + engine],
      [...choice, ...choice],
      [...choice, '--accept-billing'],
      [...choice, '--accept-billing', engine === 'claude' ? 'codex' : 'claude'],
      [...choice, '--accept-billing', engine, '--repository', '/foo'],
    ])
      assert.throws(() => selectTrial(args))
  }
})
test('the authorized host reads a single private regular file without revealing paths or values', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'trial-key-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, 'api-key')
  const trial = selectTrial(['--engine', 'codex', '--accept-billing', 'codex'])
  const read = (path: string) => trialKey(trial, { [trial.source]: path })
  for (const input of ['', 'a\nb', 'key value', 'a'.repeat(16385)]) {
    writeFileSync(file, input, { mode: 0o600 })
    assert.throws(() => read(file), { message: 'Check the private trial credential file.' })
  }
  writeFileSync(file, 'test-credential\n')
  assert.equal(read(file), 'test-credential')
  assert.throws(() =>
    trialKey(trial, { [trial.source]: file, VIBEONE_TRIAL_CLAUDE_KEY_FILE: file }),
  )
  assert.throws(() => trialKey(trial, { [trial.source]: file, VIBEONE_TRIAL_CODEX_KEY: 'unsafe' }))
  assert.throws(() => read(root))
  assert.throws(() => read('./trial'))
  const alias = join(root, 'link')
  linkSync(file, alias)
  assert.throws(() => read(file))
  unlinkSync(alias)
  if (process.platform !== 'win32') {
    symlinkSync(file, alias)
    assert.throws(() => read(alias))
    chmodSync(file, 0o640)
    assert.throws(() => read(file))
  }
})
