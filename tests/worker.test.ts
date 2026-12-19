import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { prepare, snapshot } from '../apps/runner/workspace.ts'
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
  assert.deepEqual(await snapshot(one, false), {
    changes: ['hello.txt', 'new.txt'],
    diff: undefined,
  })
  const { diff } = await snapshot(one, true)
  assert.match(diff!, /\+new file/)
  assert.doesNotMatch(diff!, /SECRET|private/)
  assert.equal(git(one.cwd, 'diff', '--cached'), '')
  await assert.rejects(prepare(repo, root, '../outside'))
  await assert.rejects(prepare(repo, repo, 'ONE-3'), /disjoint/)
  symlinkSync(one.path, join(root, 'ONE-4'), 'dir')
  await assert.rejects(prepare(repo, root, 'ONE-4'), /Unsafe/)
})
test('no plaintext runner credential or SDK key in results, no unauthenticated origins', () => {
  validateOptions(options)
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
