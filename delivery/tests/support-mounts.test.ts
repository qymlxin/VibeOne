import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

test(
  'support management mounts a read-only instance only for offline collection',
  { skip: !process.getuid?.() },
  (t) => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'vo-support-mounts-')))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const company = join(root, 'company')
    const transfer = join(root, 'my files')
    mkdirSync(company)
    mkdirSync(transfer)
    // Capture argv without reaching a container daemon or looking up a real Docker executable.
    writeFileSync(join(root, 'docker'), '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o700 })
    symlinkSync('/usr/bin/id', join(root, 'id'))
    const plan = (args: string[], exchange = transfer) =>
      spawnSync('/bin/bash', ['deploy/pilot/manage.sh', ...args], {
        encoding: 'utf8',
        env: {
          PATH: root,
          VIBEONE_IMAGE: 'vibeone:local',
          VIBEONE_INSTANCE: company,
          VIBEONE_TRANSFER: exchange,
        },
      })
    const collect = ['support', 'collect', '--to', '/transfer/test case.json']
    const verify = [
      'support',
      'verify',
      '--from',
      '/transfer/test case.json',
      '--sha256',
      '0'.repeat(64),
    ]
    for (const args of [collect, verify]) {
      const req = plan(args)
      assert.equal(req.status, 0, req.stderr)
      const tokens = req.stdout.trimEnd().split('\n')
      assert.equal(tokens[tokens.indexOf('--network') + 1], 'none')
      assert.equal(tokens[tokens.indexOf('--pull') + 1], 'never')
      assert.ok(tokens.includes('--read-only'))
      const mounts = tokens.filter((_, i) => tokens[i - 1] === '--mount')
      assert.deepEqual(
        mounts,
        args === collect
          ? [
              'type=bind,src=' + company + ',dst=/company,readonly',
              'type=bind,src=' + transfer + ',dst=/transfer',
            ]
          : ['type=bind,src=' + transfer + ',dst=/transfer,readonly'],
      )
      assert.deepEqual(
        tokens.slice(tokens.indexOf('scripts/support.ts') + 1),
        args === collect ? ['collect', '--dir', '/company', ...args.slice(2)] : args.slice(1),
      )
      for (const invalid of [
        ['--online', ...args],
        [...args, '--dir', '/tmp'],
        [...args.slice(0, 3), '/transfer/../outside'],
      ]) {
        const result = plan(invalid)
        assert.equal(result.status, 2)
        assert.equal(result.stdout, '')
      }
      assert.equal(plan(args, company).status, 2)
    }
  },
)
