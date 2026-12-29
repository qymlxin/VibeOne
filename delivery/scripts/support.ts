import { closeSync, fstatSync, fsyncSync, openSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { collectReport } from './support-collect.ts'
import { inspect, localDirectory, readBounded, sameFile } from './support-files.ts'
import { encodeReport, reportLimit, verifyReport } from './support-report.ts'

function destination(root: string, to: string) {
  const path = resolve(to)
  const folder = localDirectory(dirname(path))
  const target = join(folder, basename(path))
  if (inspect(target).state !== 'missing') throw Error()
  // Also reject aliases or a bind mount directly exposing an instance directory.
  const reserved = [root, join(root, 'data'), join(root, 'secrets')].map(
    (dir) => inspect(dir, 'directory').info,
  )
  if (!reserved[0]) throw Error()
  for (let parent = folder; ; parent = dirname(parent)) {
    const current = inspect(parent, 'directory').info
    if (!current || reserved.some((info) => info && sameFile(info, current))) throw Error()
    if (parent === dirname(parent)) break
  }
  return target
}

function writePrivate(target: string, bytes: Buffer) {
  const fd = openSync(target, 'wx', 0o600)
  let complete = false
  try {
    writeFileSync(fd, bytes)
    fsyncSync(fd)
    complete = true
  } finally {
    try {
      if (!complete && sameFile(fstatSync(fd, { bigint: true }), inspect(target).info))
        unlinkSync(target)
    } finally {
      closeSync(fd)
    }
  }
}

function readPrivate(from: string) {
  const path = resolve(from)
  const file = inspect(path)
  if (!file.info || file.state === 'shared') throw Error()
  return readBounded(path, file.info, reportLimit)
}

let failure = 'Expected collect --dir DIR --to FILE or verify --from FILE [--sha256 DIGEST].'
function run() {
  const [action, ...args] = process.argv.slice(2)
  const str = { type: 'string' } as const
  const { values, tokens } = parseArgs({
    args,
    options: { dir: str, to: str, from: str, sha256: str },
    tokens: true,
    strict: true,
  })
  if (tokens.length !== Object.keys(values).length || Object.values(values).some((v) => !v.trim()))
    throw Error()
  const { dir, to, from, sha256 } = values
  if (action === 'collect' && dir && to && !from && !sha256) {
    failure =
      'Cannot collect. Use an existing instance directory and a new private file outside it.'
    const root = localDirectory(resolve(dir))
    const target = destination(root, to)
    const bytes = encodeReport(collectReport(root))
    const summary = verifyReport(bytes)
    if (target !== destination(root, to)) throw Error()
    writePrivate(target, bytes)
    return summary
  }
  if (action === 'verify' && from && !dir && !to) {
    failure = 'Cannot verify. Check the private file, size, format and expected SHA-256.'
    return verifyReport(readPrivate(from), sha256)
  }
  throw Error()
}

try {
  console.info(JSON.stringify(run()))
} catch {
  console.error(failure)
  process.exitCode = 1
}
