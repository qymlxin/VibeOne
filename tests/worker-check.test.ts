import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { promisify } from 'node:util'
import { execFileSync, execFile } from 'node:child_process'
import { once } from 'node:events'
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkWorker } from '../apps/runner/settings.ts'

function fixture(t: TestContext) {
  const base = mkdtempSync(join(tmpdir(), 'vibe-worker-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const repo = join(base, 'origin'),
    root = join(base, 'jobs')
  mkdirSync(repo)
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.com',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'core.hooksPath=/dev/null',
        ...args,
      ],
      { cwd: repo, encoding: 'utf8' },
    )
  git('init', '--quiet')
  const filename = join(base, 'secret')
  writeFileSync(filename, 'dummy-private-sdk-key\n', { mode: 0o600 })
  const env = {
    PATH: process.env.PATH,
    VIBEONE_PROJECT: 'SHOP',
    VIBEONE_RUNNER_TOKEN: 'dummy-not-a-service-token'.repeat(2),
    VIBEONE_REPOSITORY: repo,
    VIBEONE_CHECKOUTS: root,
    VIBEONE_ORIGIN: 'https://example.org',
    OPENAI_API_KEY_FILE: filename,
  }
  return { base, root, repo, env, git }
}

test('the command rehearses a clean local checkout without polling, revealing keys or touching a job', async (t) => {
  const { base, repo, root, git, env } = fixture(t)
  let requests = 0
  const server = createServer((_, res) => {
    requests++
    res.end('null')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
  })
  const addr = server.address()
  assert(addr && typeof addr === 'object')
  env.VIBEONE_ORIGIN = 'http://127.0.0.1:' + addr.port
  const cli = promisify(execFile)
  const args = ['--experimental-strip-types', 'apps/runner/main.ts']
  // Normal startup must also fail locally before requesting a job.
  await assert.rejects(
    cli(process.execPath, args, { env, timeout: 8000 }),
    (err: Error & { stderr: string; code: number }) => {
      assert.equal(err.code, 1)
      assert.match(err.stderr, /committed HEAD/)
      assert(!err.stderr.includes(base))
      return true
    },
  )
  writeFileSync(join(repo, 'ok.md'), 'initial\n')
  git('add', 'ok.md')
  git('commit', '--quiet', '-m', 'init')
  const job = join(root, 'SHOP-1')
  mkdirSync(job, { recursive: true })
  writeFileSync(join(job, 'existing'), 'keep me')
  const { stdout, stderr } = await cli(process.execPath, [...args, '--check'], {
    env: { ...env, ANTHROPIC_API_KEY: 'dummy-second-key', VIBEONE_SHARE_DIFF: '1' },
    timeout: 15000,
  })
  assert.deepEqual(JSON.parse(stdout), {
    project: 'SHOP',
    engines: ['codex', 'claude'],
    shareDiff: true,
    localCheckout: 'verified',
  })
  for (const value of [base, env.VIBEONE_ORIGIN, 'dummy-'])
    assert(!(stdout + stderr).includes(value))
  assert.equal(requests, 0)
  assert.deepEqual(readdirSync(root), ['SHOP-1'])
  assert.equal(readFileSync(join(job, 'existing'), 'utf8'), 'keep me')
  assert.equal(git('status', '--porcelain'), '')
})

test('configuration failure categories are safe to print and reject credentials placed in a workspace', async (t) => {
  const { base, env, repo, root } = fixture(t)
  const inside = join(repo, 'credential')
  writeFileSync(inside, 'dummy-credential')
  const alias = join(base, 'alias')
  symlinkSync(inside, alias)
  mkdirSync(root)
  const child = join(root, 'mounted')
  writeFileSync(child, 'dummy-runner-token'.repeat(3))
  for (const [extra, expected] of [
    [{ OPENAI_API_KEY: 'dummy-overlap' }, /one source/],
    [{ OPENAI_API_KEY_FILE: '' }, /at least one/],
    [{ OPENAI_API_KEY_FILE: alias }, /outside/],
    [{ VIBEONE_RUNNER_TOKEN: '', VIBEONE_RUNNER_TOKEN_FILE: child }, /outside/],
    [{ OPENAI_API_KEY_FILE: join(base, 'missing') }, /file for OPENAI/],
    [{ VIBEONE_ORIGIN: 'https://dummy-secret@host/path' }, /origin/],
    [{ VIBEONE_ORIGIN: 'dummy invalid' }, /origin/],
    [{ ANTHROPIC_API_KEY: env.VIBEONE_RUNNER_TOKEN }, /distinct/],
    [{ ANTHROPIC_API_KEY: 'dummy-private-sdk-key' }, /distinct/],
    [{ VIBEONE_SHARE_DIFF: 'yes' }, /0 or 1/],
    [{ VIBEONE_RUNNER_TOKEN: 'dummy space '.repeat(5) }, /credential format/],
    [{ VIBEONE_CHECKOUTS: join(repo, 'sub') }, /separate checkout/],
  ] as const) {
    await assert.rejects(checkWorker({ ...env, ...extra }), (err: Error) => {
      assert.match(err.message, expected)
      assert(!err.message.includes(base) && !err.message.includes('dummy'))
      return true
    })
  }
})
