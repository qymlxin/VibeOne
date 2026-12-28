// Assemble on macOS from the freshly built and verified independent components.
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkKit, populateKit } from '../../../scripts/chat-catalog-kit.mjs'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'darwin') throw Error('The personal desktop archive requires macOS')
const base = fileURLToPath(new URL('../', import.meta.url))
const dist = join(base, 'dist')
const web = join(base, '../../apps/web/chat/dist')
await checkKit(web)
const stage = mkdtempSync(join(dist, '.personal-'))
const folder = join(stage, 'VibeOne Personal')
const runtime = join(folder, 'runtime')
const file = 'VibeOne-personal-mac.zip'
try {
  mkdirSync(runtime, { recursive: true })
  const ditto = (...args) => execFileSync('/usr/bin/ditto', args)
  for (const file of ['Start.command', 'Start-with-local-data.command'])
    copyFileSync(join(base, 'personal', file), join(folder, file))
  copyFileSync(
    join(base, '../../crates/local-host/target/release/vibeone-local'),
    join(runtime, 'vibeone-local'),
  )
  ditto(web, join(runtime, 'web'))
  await populateKit(join(runtime, 'web'))
  await checkKit(web)
  ditto(
    join(dist, 'workspace', 'VibeOne-darwin-' + process.arch, 'VibeOne.app'),
    join(runtime, 'VibeOne.app'),
  )
  ditto('-c', '-k', '--keepParent', folder, join(dist, file))
  const sum = execFileSync('/usr/bin/shasum', ['-a', '256', file], { cwd: dist })
  writeFileSync(join(dist, file + '.sha256'), sum)
  execFileSync('/usr/bin/shasum', ['-a', '256', '-c', file + '.sha256'], {
    cwd: dist,
    stdio: 'inherit',
  })
  console.log(join(dist, file))
} finally {
  rmSync(stage, { recursive: true, force: true })
}
