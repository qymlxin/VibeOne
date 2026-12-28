import test from 'node:test'
import assert from 'node:assert/strict'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { detector } from './detect.mjs'

test('local command detection checks executable files and installer links without invoking them', async (t) => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'local commands ')))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const dirs = [
    '.local/bin',
    '.node/node_global/bin',
    '.volta/bin',
    '.npm-global/bin',
    '.bun/bin',
    'system',
    'custom',
  ]
  const flag = join(home, 'executed')
  for (const dir of dirs) {
    const folder = join(home, dir)
    const detect = detector(home, ':relative:' + join(home, 'custom'), [join(home, 'system')])
    const command = join(folder, 'codex')
    const installer = join(folder, 'claude')
    mkdirSync(dirname(command), { recursive: true })
    mkdirSync(installer)
    writeFileSync(command, '#!/bin/sh\ntouch "' + flag + '"\n', { mode: 0o600 })
    assert.deepEqual(await detect(), { codex: false, claude: false })
    chmodSync(command, 0o700)
    assert.deepEqual(await detect(), { codex: true, claude: false })
    rmSync(installer, { recursive: true })
    symlinkSync(command, installer)
    assert.deepEqual(await detect(), { codex: true, claude: true })
    rmSync(command)
    assert.deepEqual(await detect(), { codex: false, claude: false })
    assert.equal(existsSync(flag), false)
    rmSync(installer)
  }
})
