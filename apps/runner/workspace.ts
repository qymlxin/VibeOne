import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { devNull } from 'node:os'
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { join, sep } from 'node:path'

const exec = promisify(execFile)
// Local Git plumbing only. SDK communication never goes through this module.
async function git(cwd: string, args: string[], index?: string) {
  const { stdout } = await exec(
    'git',
    ['-c', 'core.hooksPath=' + devNull, '-c', 'core.fsmonitor=false', ...args],
    {
      cwd,
      timeout: 60_000,
      maxBuffer: 4 * 1024 * 1024,
      encoding: 'utf8',
      windowsHide: true,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        LANG: 'C',
        GIT_TERMINAL_PROMPT: '0',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: devNull,
        ...(index ? { GIT_INDEX_FILE: index } : {}),
      },
    },
  )
  return stdout
}
const isInside = (base: string, child: string) => child === base || child.startsWith(base + sep)

export interface Checkout {
  cwd: string
  base: string
  path: string
}
export async function prepare(
  source: string,
  root: string,
  requirement: string,
): Promise<Checkout> {
  if (!/^[A-Z][A-Z0-9]{1,11}-[1-9][0-9]*$/.test(requirement)) throw Error('Invalid requirement')
  const repo = await realpath(source)
  await mkdir(root, { recursive: true, mode: 0o700 })
  const parent = await realpath(root)
  if (isInside(repo, parent) || isInside(parent, repo)) throw Error('Use disjoint workspace paths')
  const path = join(parent, requirement)
  const cwd = join(path, 'checkout')
  const meta = join(path, 'origin.json')
  const exists = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  if (!exists) {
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
    (await realpath(meta)) !== meta
  )
    throw Error('Unsafe checkout path')
  const record = JSON.parse(await readFile(meta, 'utf8'))
  if (record.repo !== repo || !/^[a-f0-9]{40,64}$/.test(record.base))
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
export async function snapshot(checkout: Checkout, shareDiff: boolean) {
  const { cwd, path, base } = checkout
  const scratch = await mkdtemp(join(path, '.review-'))
  const index = join(scratch, 'index')
  try {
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
    const changes = names
      .split('\0')
      .filter(Boolean)
      .slice(0, 200)
      .map((name) => name.slice(0, 400))
    const diff =
      shareDiff && changes.length
        ? await git(cwd, [...args, base, '--', '.', ...excluded], index).catch(() => undefined)
        : undefined
    return { changes, diff: diff && diff.length <= 64000 ? diff : undefined }
  } finally {
    await rm(scratch, { force: true, recursive: true })
  }
}
