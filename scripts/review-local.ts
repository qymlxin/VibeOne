import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  closeSync,
  constants,
  fstatSync,
  mkdtempSync,
  openSync,
  readSync,
  realpathSync,
  rmSync,
} from 'node:fs'
import { devNull, tmpdir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { objectId } from '../packages/contracts/runner.ts'
import {
  reviewTicket,
  sourceBranch,
  exportManifest,
  verifiedReview,
  type ReviewTicketData,
} from '../packages/contracts/review.ts'

export class ReviewError extends Error {}
export function ensure(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new ReviewError(reason)
}
export function digest(data: string | Buffer) {
  return createHash('sha256').update(data).digest('hex')
}

export function readBounded(path: string, limit: number, secret = false) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const f = fstatSync(fd)
    ensure(
      f.isFile() && f.nlink === 1 && f.size > 0 && f.size <= limit,
      'Expected a non-empty regular file of bounded size without links',
    )
    if (secret)
      ensure(
        f.uid === process.getuid?.() && !(f.mode & 0o077),
        'Use an owner-only token file on the review host',
      )
    const data = Buffer.alloc(f.size)
    let offset = 0
    while (offset < data.length) {
      const n = readSync(fd, data, offset, data.length - offset, null)
      ensure(n > 0, 'Unexpected end of input')
      offset += n
    }
    const now = fstatSync(fd)
    ensure(f.size === now.size && f.ctimeMs === now.ctimeMs, 'Input changed during verification')
    return data
  } finally {
    closeSync(fd)
  }
}
export function readJson(path: string) {
  return JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(readBounded(path, 32768)),
  ) as unknown
}
function git(cwd: string, args: string[], input?: Buffer, objects?: string) {
  try {
    return execFileSync(
      'git',
      [
        '--no-replace-objects',
        '-c',
        'core.hooksPath=' + devNull,
        '-c',
        'core.fsmonitor=false',
        ...args,
      ],
      {
        input,
        cwd,
        timeout: 60000,
        maxBuffer: 8 * 1024 * 1024,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          LANG: 'C',
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_CONFIG_GLOBAL: devNull,
          GIT_TERMINAL_PROMPT: '0',
          GIT_ALLOW_PROTOCOL: '',
          GIT_NO_LAZY_FETCH: '1',
          GIT_OPTIONAL_LOCKS: '0',
          ...(objects ? { GIT_ALTERNATE_OBJECT_DIRECTORIES: objects } : {}),
        },
      },
    )
  } catch {
    throw new ReviewError(
      'Git verification failed. Check the trusted full clone, source branch, base and patch',
    )
  }
}
function replay(repo: string, source: string, ticket: ReviewTicketData, patch: Buffer) {
  const { base, tree, files } = ticket.checkpoint
  const tip = () =>
    objectId.parse(
      git(repo, ['rev-parse', '--verify', 'refs/heads/' + source])
        .toString()
        .trim(),
    )
  const commit = tip()
  const objects = git(repo, ['rev-parse', '--path-format=absolute', '--git-path', 'objects'])
    .toString()
    .trimEnd()
  ensure(
    isAbsolute(objects) && !objects.includes(delimiter) && !/[\r\n"]/.test(objects),
    'Use an unambiguous absolute Git object directory',
  )
  // Only the disposable repository receives objects from the patch. No checkout, ref writes or hooks.
  const scratch = mkdtempSync(join(tmpdir(), 'vibeone-review-'))
  try {
    git(scratch, [
      'init',
      '--quiet',
      '--bare',
      '--template=',
      '--object-format=' + (base.length === 40 ? 'sha1' : 'sha256'),
    ])
    const run = (args: string[], input?: Buffer) => git(scratch, args, input, objects)
    const text = (...args: string[]) => run(args).toString().trim()
    ensure(
      text('cat-file', '-t', base) === 'commit' && text('cat-file', '-t', commit) === 'commit',
      'Expected a base and source commit',
    )
    const bytes = run(['cat-file', 'commit', commit])
    ensure(
      run(['hash-object', '-t', 'commit', '--stdin'], bytes).toString().trim() === commit,
      'Local commit hash mismatch',
    )
    const header = bytes.toString().split('\n\n', 1)[0]!.split('\n')
    const parents = header.filter((row) => row.startsWith('parent '))
    ensure(
      parents.length === 1 && parents[0] === 'parent ' + base && header[0] === 'tree ' + tree,
      'Source must be one commit directly above the expected base and match the reviewed tree',
    )
    run(['read-tree', base])
    run(['apply', '--cached', '--whitespace=nowarn', '-'], patch)
    const changed = run([
      'diff',
      '--cached',
      '--no-renames',
      '--no-ext-diff',
      '--no-textconv',
      '--name-only',
      '-z',
      base,
      '--',
    ])
      .toString()
      .split('\0')
      .filter(Boolean)
    ensure(
      changed.length === files && text('write-tree') === tree,
      'Patch replay did not reproduce the file count and tree',
    )
    ensure(tip() === commit, 'Local source branch changed during verification')
    return commit
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}
export type ReviewFiles = { ticket: string; from: string; repo: string; source: string }
export function checkReview(inputs: ReviewFiles) {
  const ticket = reviewTicket.parse(readJson(inputs.ticket))
  const source = sourceBranch.parse(inputs.source)
  ensure(source !== ticket.target.branch, 'Source and target branches must differ')
  const manifest = exportManifest.parse(readJson(join(inputs.from, 'manifest.json')))
  const { requirement, checkpoint } = ticket
  ensure(
    manifest.requirement === requirement &&
      requirement.startsWith(manifest.project + '-') &&
      manifest.base === checkpoint.base &&
      manifest.tree === checkpoint.tree &&
      manifest.files === checkpoint.files,
    'Runner manifest does not match the review ticket',
  )
  const patch = readBounded(join(inputs.from, 'changes.patch'), 16 * 1024 * 1024)
  ensure(digest(patch) === manifest.sha256, 'Patch digest differs from the manifest')
  const commit = replay(realpathSync(inputs.repo), source, ticket, patch)
  return verifiedReview.parse({ ticket, source, commit, patch: manifest.sha256 })
}
