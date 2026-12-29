import type { Checkpoint } from '../../packages/contracts/model.ts'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { devNull } from 'node:os'
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

const exec = promisify(execFile)
// Local Git plumbing only. SDK communication never goes through this module.
async function gitBytes(cwd: string, args: string[], index?: string, limit = 4 * 1024 * 1024) {
  const { stdout } = await exec(
    'git',
    ['-c', 'core.hooksPath=' + devNull, '-c', 'core.fsmonitor=false', ...args],
    {
      cwd,
      timeout: 60_000,
      maxBuffer: limit,
      encoding: 'buffer',
      windowsHide: true,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        LANG: 'C',
        GIT_TERMINAL_PROMPT: '0',
        GIT_ALLOW_PROTOCOL: 'file',
        GIT_NO_LAZY_FETCH: '1',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: devNull,
        ...(index ? { GIT_INDEX_FILE: index } : {}),
      },
    },
  )
  return stdout
}
async function git(cwd: string, args: string[], index?: string) {
  return (await gitBytes(cwd, args, index)).toString('utf8')
}
export function isInside(base: string, child: string) {
  const rel = relative(base, child)
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)
}

// Resolve symlinks in the existing part of a path before creating missing parents.
export async function resolvedTarget(dir: string): Promise<string> {
  try {
    return await realpath(dir)
  } catch (error) {
    const parent = dirname(dir)
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || dir === parent) throw error
    return join(await resolvedTarget(parent), basename(dir))
  }
}

export async function workspacePaths(source: string, root: string) {
  const repo = await realpath(source)
  const parent = await resolvedTarget(resolve(root))
  if (isInside(repo, parent) || isInside(parent, repo)) throw Error('Use disjoint workspace paths')
  return { repo, parent }
}
async function checkoutRoot(source: string, root: string, existingOnly = false) {
  const paths = await workspacePaths(source, root)
  if (!existingOnly) await mkdir(paths.parent, { recursive: true, mode: 0o700 })
  if ((await realpath(paths.parent)) !== paths.parent) throw Error('Unsafe checkout root')
  return paths
}

// A successful run exercises the same local clone, temporary index and cleanup as the worker.
export async function rehearse(source: string, root: string, project: string) {
  const { repo, parent } = await checkoutRoot(source, root)
  const dir = await mkdtemp(join(parent, '.check-'))
  try {
    const checkout = await prepare(repo, dir, project + '-1')
    const { checkpoint } = await snapshot(checkout, false)
    const initial = (await git(checkout.cwd, ['rev-parse', '--verify', 'HEAD^{tree}'])).trim()
    if (checkpoint.files || checkpoint.tree !== initial) throw new CheckoutChanged()
  } finally {
    await rm(dir, { force: true, recursive: true })
  }
}

export interface Checkout {
  cwd: string
  base: string
  path: string
}
export async function prepare(
  source: string,
  root: string,
  requirement: string,
  existingOnly = false,
): Promise<Checkout> {
  if (!/^[A-Z][A-Z0-9]{1,11}-[1-9][0-9]*$/.test(requirement)) throw Error('Invalid requirement')
  const { repo, parent } = await checkoutRoot(source, root, existingOnly)
  const path = join(parent, requirement)
  const cwd = join(path, 'checkout')
  const meta = join(path, 'origin.json')
  const exists = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  if (!exists) {
    if (existingOnly) throw Error('No existing checkout for this requirement')
    const temp = await mkdtemp(join(parent, '.initial-'))
    try {
      await git(temp, [
        'clone',
        '--quiet',
        '--no-local',
        '--no-tags',
        '--single-branch',
        '--depth=1',
        '--',
        repo,
        'checkout',
      ])
      const checkout = join(temp, 'checkout')
      await git(checkout, ['remote', 'remove', 'origin'])
      const base = (await git(checkout, ['rev-parse', 'HEAD'])).trim()
      await writeFile(join(temp, 'origin.json'), JSON.stringify({ repo, base }), { mode: 0o600 })
      await rename(temp, path)
    } finally {
      await rm(temp, { force: true, recursive: true })
    }
  }
  if (
    (await realpath(cwd)) !== cwd ||
    (await realpath(join(cwd, '.git'))) !== join(cwd, '.git') ||
    (await realpath(meta)) !== meta ||
    !(await lstat(join(cwd, '.git'))).isDirectory() ||
    !(await lstat(meta)).isFile()
  )
    throw Error('Unsafe checkout path')
  const record = JSON.parse(await readFile(meta, 'utf8'))
  if (record.repo !== repo || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(record.base))
    throw Error('Checkout does not belong to this repository')
  return { cwd, path, base: record.base }
}
// Apply at every depth, including the root. This is a last filter, not a secret scanner.
const excluded = [
  '.env*',
  '*.pem',
  '*.key',
  '*.p12',
  '*.pfx',
  '*.jks',
  '.ssh/**',
  '.npmrc',
  '.netrc',
  '.aws/**',
  '.kube/**',
  '.pypirc',
  'id_rsa',
  'id_ed25519',
].map((glob) => ':(exclude,glob,icase)**/' + glob)
export class CheckoutChanged extends Error {}
export function verifyCheckpoint(actual: Checkpoint, expected: Pick<Checkpoint, 'base' | 'tree'>) {
  if (actual.base !== expected.base || actual.tree !== expected.tree)
    throw new CheckoutChanged('Checkout differs from the recorded checkpoint')
}
async function withIndex<T>(
  checkout: Checkout,
  inspect: (
    record: Checkpoint,
    names: string[],
    args: string[],
    index: string,
    scratch: string,
  ) => Promise<T>,
) {
  const { cwd, path, base } = checkout
  const scratch = await mkdtemp(join(path, '.review-'))
  const index = join(scratch, 'index')
  try {
    if ((await git(cwd, ['rev-parse', '--verify', 'HEAD'])).trim() !== base)
      throw new CheckoutChanged('Checkout HEAD changed')
    // A private temporary index includes new files without changing the developer's staging area.
    await git(cwd, ['read-tree', base], index)
    await git(cwd, ['add', '-A', '--', '.', ...excluded], index)
    const args = [
      'diff',
      '--cached',
      '--no-ext-diff',
      '--no-textconv',
      '--no-color',
      '--no-renames',
    ]
    const names = await git(
      cwd,
      [...args, '--name-only', '-z', base, '--', '.', ...excluded],
      index,
    )
    const paths = names.split('\0').filter(Boolean)
    const tree = (await git(cwd, ['write-tree'], index)).trim()
    return await inspect({ base, tree, files: paths.length }, paths, args, index, scratch)
  } finally {
    await rm(scratch, { force: true, recursive: true })
  }
}

export function snapshot(checkout: Checkout, shareDiff: boolean) {
  return withIndex(checkout, async (checkpoint, paths, args, index) => {
    const changes = paths.slice(0, 200).map((name) => name.slice(0, 400))
    const diff =
      shareDiff && changes.length
        ? await git(checkout.cwd, [...args, checkpoint.base, '--', '.', ...excluded], index).catch(
            () => undefined,
          )
        : undefined
    return { checkpoint, changes, diff: diff && diff.length <= 64000 ? diff : undefined }
  })
}

export function verifiedPatch(checkout: Checkout, expected: Pick<Checkpoint, 'base' | 'tree'>) {
  return withIndex(checkout, async (checkpoint, _, args, index, scratch) => {
    verifyCheckpoint(checkpoint, expected)
    if (!checkpoint.files) throw Error('No changes to export')
    const { cwd, base } = checkout
    const patch = await gitBytes(
      cwd,
      [
        ...args,
        '--binary',
        '--full-index',
        '--src-prefix=a/',
        '--dst-prefix=b/',
        base,
        '--',
        '.',
        ...excluded,
      ],
      index,
      16 * 1024 * 1024,
    )
    const file = join(scratch, 'review.patch'),
      replay = join(scratch, 'verify')
    await writeFile(file, patch, { mode: 0o600, flag: 'wx' })
    await git(cwd, ['read-tree', base], replay)
    await git(cwd, ['apply', '--cached', '--whitespace=nowarn', '--', file], replay)
    if ((await git(cwd, ['write-tree'], replay)).trim() !== checkpoint.tree)
      throw Error('Patch does not reproduce the recorded tree')
    return { checkpoint, patch }
  })
}
