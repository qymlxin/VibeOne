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
async function collect(base, prefix, out, omitNested) {
  const folder = join(base, prefix)
  check((await lstat(folder)).isDirectory())
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (omitNested && entry.name === 'node_modules') continue
    const path = join(prefix, entry.name)
    if (entry.isDirectory()) await collect(base, path, out, omitNested)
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
  // Bound file descriptors, including when checking the optional npm tree.
  await Promise.all(Array.from({ length: 8 }, next))
  return Object.fromEntries(entries)
}

export async function tree(base, expected, signal) {
  const paths = []
  check((await realpath(base)) === base)
  await collect(base, '', paths, false)
  return inventory(base, paths, expected, signal)
}

// At build time reconstruct the same flat and nested placements as npm ci
// without including other workspaces, .bin links or foreign OS packages.
export async function lockedFiles(root, lock) {
  const paths = []
  for (const [name, entry] of Object.entries(lock.packages)) {
    if (
      !name ||
      (entry.os && !entry.os.includes(process.platform)) ||
      (entry.cpu && !entry.cpu.includes(process.arch))
    )
      continue
    const folder = join(root, name)
    check(
      name.startsWith('node_modules/') &&
        !name.split('/').includes('..') &&
        (await realpath(folder)) === folder,
    )
    await collect(root, name, paths, true)
  }
  return inventory(root, paths)
}
