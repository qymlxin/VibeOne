// Build on the target platform. Keep generated runtime data outside the source tree.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { prepareNodeKit } from './chat-node-kit.mjs'
import { checkKit, populateKit } from './chat-catalog-kit.mjs'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
  await checkKit(web)
  function archive(name, dir, entries) {
    const file = 'vibeone-' + name + '-' + suffix + '.tar.gz'
    const path = join(artifacts, file)
    run(dir, 'tar', ['-czf', path, ...entries])
    sums.push(createHash('sha256').update(readFileSync(path)).digest('hex') + '  ' + file)
  }
  const nodeDir = join(build, 'node-source')
  mkdirSync(nodeDir)
  archive('node-source', nodeDir, await prepareNodeKit(nodeDir))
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
    if (name !== 'tools') {
      const copy = join(dir, 'web')
      cpSync(web, copy, { recursive: true })
      if (name === 'personal') {
        await populateKit(copy)
        // This standalone candidate has no trust policy or operator signature.
        archive('apps', join(copy, 'assets'), ['apps'])
      } else await checkKit(copy)
    }
    archive(name, dir, [...programs, ...(name === 'tools' ? [] : ['web'])])
  }
  await checkKit(web)
  writeFileSync(join(artifacts, 'SHA256SUMS'), sums.join('\n') + '\n')
  console.log('Native chat preview packages:', artifacts)
} finally {
  rmSync(build, { recursive: true, force: true })
}
