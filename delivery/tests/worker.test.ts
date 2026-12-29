import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { exportReview } from '../apps/runner/export.ts'
import { existsSync, statSync, readdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { prepare, snapshot, rehearse, isInside } from '../apps/runner/workspace.ts'
import { runJob, safeAnswer, validateOptions } from '../apps/runner/worker.ts'
import { testKey } from './fixtures.ts'

const options = {
  url: 'https://example.org',
  token: testKey('RUNNER'),
  keys: { codex: 'test' },
  project: 'ONE',
  root: 'root',
  repo: 'repo',
  shareDiff: false,
}
test('isolated clones retain work between roles, include untracked changes, and leave the source and index clean', async (t) => {
  const parent = mkdtempSync(join(tmpdir(), 'vibe-repo-'))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  const root = join(parent, 'work'),
    repo = join(parent, 'origin')
  mkdirSync(repo)
  const git = (cwd: string, ...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.org',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'core.hooksPath=/dev/null',
        ...args,
      ],
      { cwd, encoding: 'utf8' },
    )
  git(repo, 'init', '--quiet')
  writeFileSync(join(repo, 'hello.txt'), 'before\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '--quiet', '-m', 'fixture')
  const one = await prepare(repo, root, 'ONE-1')
  const two = await prepare(repo, root, 'ONE-2')
  writeFileSync(join(one.cwd, 'hello.txt'), 'after\n')
  writeFileSync(join(one.cwd, 'new.txt'), 'new file\n')
  writeFileSync(join(one.cwd, '.env'), 'SECRET')
  writeFileSync(join(one.cwd, 'test.pem'), 'private')
  for (const secret of [
    '.netrc',
    'sub/a.KEY',
    'sub/nested/b.p12',
    'sub/id_rsa',
    '.ssh/config',
    'src/.env.local',
    'src/.aws/credentials',
    '.kube/config',
    'vault/sub/.npmrc',
  ]) {
    const path = join(one.cwd, secret)
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, 'private')
  }
  assert.deepEqual(await prepare(repo, root, 'ONE-1'), one)
  assert.equal(readFileSync(join(two.cwd, 'hello.txt'), 'utf8'), 'before\n')
  assert.equal(git(repo, 'status', '--porcelain'), '')
  assert.equal(git(one.cwd, 'remote'), '')
  await rehearse(repo, root, 'ONE')
  assert.deepEqual(readdirSync(root).sort(), ['ONE-1', 'ONE-2'])
  assert.equal(readFileSync(join(one.cwd, 'hello.txt'), 'utf8'), 'after\n')
  assert.equal(isInside('/', '/tmp'), true)
  assert.equal(isInside(repo, repo + '-new'), false)
  const link = join(parent, 'link')
  symlinkSync(repo, link, 'dir')
  await assert.rejects(rehearse(repo, join(link, 'missing', 'nested'), 'ONE'), /disjoint/)
  assert.equal(existsSync(join(repo, 'missing')), false)
  const empty = join(parent, 'empty')
  mkdirSync(empty)
  git(empty, 'init', '--quiet')
  const fresh = join(parent, 'new', 'checkouts')
  await assert.rejects(rehearse(empty, fresh, 'ONE'))
  assert.deepEqual(readdirSync(fresh), [])
  await rehearse(repo, fresh, 'ONE')
  assert.deepEqual(readdirSync(fresh), [])
  const preview = await snapshot(one, false)
  assert.deepEqual(preview.changes, ['hello.txt', 'new.txt'])
  assert.equal(preview.diff, undefined)
  assert.equal(preview.checkpoint.base, one.base)
  assert.equal(preview.checkpoint.files, 2)
  const { diff } = await snapshot(one, true)
  assert.match(diff!, /\+new file/)
  assert.doesNotMatch(diff!, /SECRET|private/)
  assert.equal(git(one.cwd, 'diff', '--cached'), '')
  const request = {
    project: 'ONE',
    root,
    repo,
    requirement: 'ONE-1',
    ...preview.checkpoint,
    to: join(parent, 'out', 'review'),
  }
  await assert.rejects(exportReview({ ...request, requirement: 'ONE-123' }), /existing/)
  assert.equal(existsSync(join(root, 'ONE-123')), false)
  await assert.rejects(exportReview({ ...request, project: 'TWO' }), /Invalid/)
  await assert.rejects(exportReview({ ...request, to: join(repo, 'export') }), /outside/)
  await assert.rejects(
    exportReview({ ...request, requirement: 'ONE-2', ...(await snapshot(two, false)).checkpoint }),
    /No changes/,
  )
  writeFileSync(join(one.cwd, '图.bin'), Buffer.from([0, 1, 2, 255]))
  await assert.rejects(exportReview(request), /differs/)
  assert.equal(existsSync(request.to), false)
  const outcomes: unknown[] = []
  await runJob(
    { ...options, repo, root, keys: {} },
    {
      id: 'drift',
      project: 'ONE',
      engine: 'codex',
      requirement: 'ONE-1',
      role: 'reviewer',
      expected: preview.checkpoint,
      prompt: '',
      lease: 'lease',
    },
    async (action, body) => {
      if (action === 'finish') outcomes.push(body)
    },
    new AbortController().signal,
  )
  assert.match(JSON.stringify(outcomes), /checkout_changed/)
  const snapshot2 = await snapshot(one, false)
  const final = { ...request, ...snapshot2.checkpoint }
  const manifest = await exportReview(final)
  assert.equal(manifest.files, 3)
  assert.equal(statSync(join(request.to, 'changes.patch')).mode & 0o777, 0o600)
  const patch = readFileSync(join(request.to, 'changes.patch'))
  assert.doesNotMatch(patch.toString(), /SECRET|private/)
  assert.match(patch.toString(), /GIT binary patch/)
  assert.equal(manifest.sha256, createHash('sha256').update(patch).digest('hex'))
  await assert.rejects(exportReview(final), /EEXIST/)
  assert.equal(git(one.cwd, 'diff', '--cached'), '')
  assert.equal(git(repo, 'status', '--porcelain'), '')
  git(two.cwd, 'apply', '--index', join(request.to, 'changes.patch'))
  assert.equal(git(two.cwd, 'write-tree').trim(), manifest.tree)
  assert.deepEqual(readFileSync(join(two.cwd, '图.bin')), Buffer.from([0, 1, 2, 255]))
  const cli = join(parent, 'cli-export')
  execFileSync(
    process.execPath,
    [
      '--experimental-strip-types',
      'scripts/export-review.ts',
      '--requirement',
      'ONE-1',
      '--base',
      final.base,
      '--tree',
      final.tree,
      '--to',
      cli,
    ],
    {
      env: {
        PATH: process.env.PATH,
        VIBEONE_REPOSITORY: repo,
        VIBEONE_CHECKOUTS: root,
        VIBEONE_PROJECT: 'ONE',
      },
    },
  )
  assert.deepEqual(readFileSync(join(cli, 'changes.patch')), patch)
  await assert.rejects(prepare(repo, root, '../outside'))
  await assert.rejects(prepare(repo, repo, 'ONE-3'), /disjoint/)
  symlinkSync(one.path, join(root, 'ONE-4'), 'dir')
  await assert.rejects(prepare(repo, root, 'ONE-4'), /Unsafe/)
})
test('no plaintext runner credential or SDK key in results, no unauthenticated origins', () => {
  validateOptions(options)
  assert.throws(() =>
    safeAnswer(
      {
        summary: 'ok',
        checkpoint: { base: 'a'.repeat(40), tree: 'b'.repeat(40), files: 1 },
        changes: Array(200).fill('测'.repeat(400)),
        diff: '\u0000'.repeat(64000),
      },
      [],
    ),
  )
  assert.throws(() => validateOptions({ ...options, url: 'http://company.internal' }))
  assert.throws(() => validateOptions({ ...options, keys: {} }))
  assert.throws(() =>
    safeAnswer({ summary: 'ok', diff: 'a key ' + options.token }, [options.token]),
  )
})
test('broken repository is terminal and cannot launch a model', async () => {
  const calls: Array<[string, unknown]> = []
  await runJob(
    { ...options, repo: '/no-such-vibeone-checkout', keys: {} },
    {
      engine: 'codex',
      id: 'example',
      role: 'architect',
      requirement: 'ONE-1',
      prompt: '',
      project: 'ONE',
      lease: 'lease',
    },
    async (action, body) => {
      calls.push([action, body])
    },
    new AbortController().signal,
  )
  assert.equal(calls[0]?.[0], 'finish')
  assert.match(JSON.stringify(calls), /workspace_error/)
})

test('a read-only handoff independently rejects an edit before even touching the checkout', async () => {
  const calls: unknown[] = []
  await runJob(
    { ...options, readOnly: true, repo: '/no-such-vibeone-checkout', keys: {} },
    {
      engine: 'codex',
      id: 'noedit',
      role: 'developer',
      requirement: 'ONE-1',
      prompt: '',
      project: 'ONE',
      lease: 'lease',
    },
    async (action, body) => {
      calls.push([action, body])
    },
    new AbortController().signal,
  )
  assert.deepEqual(calls, [
    [
      'finish',
      {
        id: 'noedit',
        lease: 'lease',
        steps: [],
        completion: { status: 'failed', error: 'cancelled' },
      },
    ],
  ])
})
