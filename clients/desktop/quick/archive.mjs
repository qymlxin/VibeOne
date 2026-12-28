import { execFileSync } from 'node:child_process'
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const app = join(dist, 'personal', 'VibeOne-darwin-' + process.arch, 'VibeOne.app')
const file = 'VibeOne-personal-mac.zip'
const stage = mkdtempSync(join(dist, '.archive-'))
try {
  execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', app, join(stage, file)])
  writeFileSync(
    join(stage, file + '.sha256'),
    execFileSync('/usr/bin/shasum', ['-a', '256', file], { cwd: stage }),
  )
  execFileSync('/usr/bin/shasum', ['-a', '256', '-c', file + '.sha256'], {
    cwd: stage,
    stdio: 'inherit',
  })
  for (const name of [file, file + '.sha256']) renameSync(join(stage, name), join(dist, name))
} finally {
  rmSync(stage, { recursive: true, force: true })
}
