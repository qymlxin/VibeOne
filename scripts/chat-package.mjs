// Build native programs on the target platform, then package them together.
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { packageHosts } from './chat-archive.mjs'
import { verifyPackage } from './verify-chat-package.mjs'

if (!['darwin', 'linux'].includes(process.platform)) throw Error('Use a Unix build host')
const { values } = parseArgs({ options: { output: { type: 'string' } } })
const suffix = [process.platform, process.arch, randomUUID()].join('-')
const out = resolve(values.output ?? join('dist/chat', suffix))
const build = mkdtempSync(join(tmpdir(), 'vo-package-'))
const run = (cwd, name, args) => execFileSync(name, args, { cwd, stdio: 'inherit' })
try {
  const binaries = { 'chat-host': join(build, 'chat-host') }
  for (const [program, root] of Object.entries({
    'vibeone-local': 'crates/local-host',
    'vibeone-chat': 'crates/chat-cli',
    'vibeone-history-import': 'crates/history-import',
  })) {
    run(root, 'cargo', ['build', '--locked', '--release', '--target-dir', 'target'])
    binaries[program] = join(root, 'target', 'release', program)
  }
  run('services/chat', 'go', [
    'build',
    '-trimpath',
    '-mod=readonly',
    '-buildvcs=false',
    '-o',
    binaries['chat-host'],
    './cmd/chat-host',
  ])
  const file = await packageHosts({ binaries, web: 'apps/web/chat/dist', out })
  await verifyPackage(file)
  console.log('Verified native package:', file)
} finally {
  rmSync(build, { recursive: true, force: true })
}
