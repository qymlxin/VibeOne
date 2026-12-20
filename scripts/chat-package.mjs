// Build on the target platform. Keep generated runtime data outside the source tree.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

if (!['darwin', 'linux'].includes(process.platform))
  throw Error('The personal package requires Unix permissions')
const out = resolve('dist/chat')
mkdirSync(out, { recursive: true })
const suffix = process.platform + '-' + process.arch
const artifacts = mkdtempSync(join(out, suffix + '-'))
const build = mkdtempSync(join(tmpdir(), 'vo-package-'))
const run = (cwd, name, args) => execFileSync(name, args, { cwd, stdio: 'inherit' })
const sums = []
try {
  const web = 'apps/web/chat/dist'
  const catalog = JSON.parse(readFileSync(join(web, 'assets/apps/catalog.json'), 'utf8'))
  if (catalog.apps.length || readdirSync(join(web, 'assets/apps')).length !== 1)
    throw Error('Expected a clean web build')
  for (const [name, programs] of Object.entries({
    personal: ['vibeone-local'],
    server: ['chat-host'],
    tools: ['vibeone-history-import', 'vibeone-chat', 'chat-intake'],
  })) {
    const dir = join(build, name)
    mkdirSync(dir)
    for (const program of programs) {
      const output = join(dir, program)
      if (program.startsWith('vibeone-')) {
        const root = {
          'vibeone-local': 'crates/local-host',
          'vibeone-chat': 'crates/chat-cli',
          'vibeone-history-import': 'crates/history-import',
        }[program]
        run(root, 'cargo', ['build', '--locked', '--release', '--target-dir', 'target'])
        cpSync(join(root, 'target', 'release', program), output)
      } else {
        run(program === 'chat-host' ? 'services/chat' : 'services/delivery', 'go', [
          'build',
          '-trimpath',
          '-mod=readonly',
          '-buildvcs=false',
          '-o',
          output,
          './cmd/' + program,
        ])
      }
    }
    if (name !== 'tools') cpSync(web, join(dir, 'web'), { recursive: true })
    const file = 'vibeone-' + name + '-' + suffix + '.tar.gz'
    const path = join(artifacts, file)
    run(dir, 'tar', ['-czf', path, ...programs, ...(name === 'tools' ? [] : ['web'])])
    sums.push(createHash('sha256').update(readFileSync(path)).digest('hex') + '  ' + file)
  }
  writeFileSync(join(artifacts, 'SHA256SUMS'), sums.join('\n') + '\n')
  console.log('Native chat preview packages:', artifacts)
} finally {
  rmSync(build, { recursive: true, force: true })
}
