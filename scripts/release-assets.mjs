// Combine separate, immutable workflow inputs. No dependency installation or network access.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { checksum, packages, verifyChecksum, version } from './release-files.mjs'

export async function collect(input, output, revision) {
  if (!/^[a-f0-9]{40}$/.test(revision)) throw Error('Expected the full build revision')
  if (existsSync(output)) throw Error('Choose a new output directory: ' + output)
  const release = await version()
  const dirs = await readdir(input, { withFileTypes: true })
  const parts = Object.entries(packages)
  if (dirs.length !== parts.length) throw Error('Missing or duplicate build inputs')
  await mkdir(dirname(output), { recursive: true })
  const staging = await mkdtemp(join(dirname(output), '.release-'))
  try {
    const sums = []
    for (const [kind, name] of parts) {
      const prefix = 'internal-' + kind + '-v' + release + '-' + revision + '-'
      const matches = dirs.filter(
        (entry) =>
          entry.isDirectory() &&
          entry.name.startsWith(prefix) &&
          /^[1-9][0-9]*$/.test(entry.name.slice(prefix.length)),
      )
      if (matches.length !== 1) throw Error('Missing or duplicate input: ' + prefix)
      const dir = join(input, matches[0].name)
      const files = await readdir(dir)
      if (files.length !== 2 || !files.includes(name) || !files.includes(name + '.sha256'))
        throw Error('Unexpected files in ' + kind)
      const source = join(dir, name)
      const line = await verifyChecksum(source)
      const dest = join(staging, name)
      await copyFile(source, dest)
      if ((await checksum(dest)) !== line) throw Error('Changed while copying ' + name)
      sums.push(line)
    }
    await writeFile(join(staging, 'SHA256SUMS'), sums.join(''), { flag: 'wx' })
    await rename(staging, output)
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: { input: { type: 'string' }, output: { type: 'string' } },
  })
  if (!values.input) throw Error('Specify --input with the three build directories')
  const output = resolve(values.output ?? 'dist/release')
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  await collect(resolve(values.input), output, revision)
  console.log('Verified release directory:', output)
}
