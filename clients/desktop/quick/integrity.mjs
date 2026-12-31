import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { open, readdir, realpath, lstat } from 'node:fs/promises'
import { join } from 'node:path'

const check = (condition) => {
  if (!condition) throw Error('sdk')
}
const checkFlag = (stat) => Boolean(stat.mode & 0o111)

// Check the complete name set before opening any content. Neither unexpected
// files nor symlink targets are read, including inside a damaged installation.
async function collect(base, prefix, out) {
  const folder = join(base, prefix)
  check((await lstat(folder)).isDirectory())
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(prefix, entry.name)
    if (entry.isDirectory()) await collect(base, path, out)
    else {
      check(entry.isFile())
      out.push(path)
    }
  }
}

async function digest(path, expected) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await file.stat()
    check(stat.isFile() && stat.nlink === 1 && stat.size <= 1024 * 1024 * 1024)
    if (expected) check(stat.size === expected[0] && checkFlag(stat) === expected[1])
    const hash = createHash('sha256')
    if (stat.size < 256 * 1024) hash.update(await file.readFile())
    else
      for await (const chunk of file.createReadStream({
        autoClose: false,
        highWaterMark: 512 * 1024,
      }))
        hash.update(chunk)
    const value = hash.digest('hex')
    check((!expected || value === expected[2]) && stat.ctimeMs === (await file.stat()).ctimeMs)
    return [stat.size, checkFlag(stat), value]
  } finally {
    await file.close()
  }
}

async function inventory(base, paths, expected, signal) {
  if (expected)
    check(
      paths.length === Object.keys(expected).length &&
        paths.every((p) => Object.hasOwn(expected, p)),
    )
  const entries = new Array(paths.length)
  let offset = 0
  async function next() {
    while (offset < paths.length) {
      signal?.throwIfAborted()
      const i = offset++,
        path = paths[i]
      entries[i] = [path, await digest(join(base, path), expected?.[path])]
    }
  }
  paths.sort()
  // Keep the number of open descriptors bounded.
  await Promise.all(Array.from({ length: 8 }, next))
  return Object.fromEntries(entries)
}

export async function tree(base, expected, signal) {
  const paths = []
  check((await realpath(base)) === base)
  await collect(base, '', paths)
  return inventory(base, paths, expected, signal)
}

// Only the two reviewed JavaScript distributions can sit next to the worker.
// A new platform bundle or executable must not slip in during an SDK upgrade.
export async function runnerInventory(root) {
  const files = await tree(root)
  const codex = 'node_modules/@openai/codex-sdk/'
  const claude = 'node_modules/@anthropic-ai/claude-agent-sdk/'
  for (const name of [
    'worker.cjs',
    'zod-LICENSE.txt',
    codex + 'package.json',
    codex + 'dist/index.js',
    codex + 'LICENSE',
    claude + 'package.json',
    claude + 'sdk.mjs',
    claude + 'LICENSE.md',
  ])
    check(Object.hasOwn(files, name))
  for (const [name, [, executable]] of Object.entries(files)) {
    check(!executable)
    if (name === 'worker.cjs' || name === 'zod-LICENSE.txt') continue
    if (name.startsWith(codex))
      check(
        /^(?:LICENSE|README\.md|package\.json|dist\/index\.(?:js(?:\.map)?|d\.ts))$/.test(
          name.slice(codex.length),
        ),
      )
    else
      check(
        name.startsWith(claude) &&
          /^(?:LICENSE\.md|README\.md|package\.json|manifest(?:\.zst)?\.json|(?:sdk|bridge|testing|core|core-[\w-]+|browser-sdk|extractFromBunfs|agentSdkTypes|sdk-tools)\.(?:js|mjs|d\.ts))$/.test(
            name.slice(claude.length),
          ),
      )
  }
  return files
}
