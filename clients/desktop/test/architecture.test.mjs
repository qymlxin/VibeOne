import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { verifyAppleSilicon } from '../distribution/architecture.mjs'

test(
  'the image verifier accepts arm64 and rejects Intel-only code on the PR runner',
  {
    skip: process.platform !== 'darwin' || process.arch !== 'arm64',
  },
  (t) => {
    // Build two tiny Mach-O objects with the selected Xcode tools. Neither is executed.
    const root = mkdtempSync(join(tmpdir(), 'vo lipo '))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    for (const arch of ['arm64', 'x86_64']) {
      const file = join(root, arch + '.o')
      execFileSync('/usr/bin/clang', ['-arch', arch, '-x', 'c', '-c', '-', '-o', file], {
        input: 'int fixture(void) { return 1; }\n',
      })
      if (arch === 'arm64') verifyAppleSilicon(file)
      else assert.throws(() => verifyAppleSilicon(file), { status: 1 })
    }
    verifyAppleSilicon(process.execPath)
  },
)
