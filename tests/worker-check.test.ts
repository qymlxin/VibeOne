import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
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

test('a plan pins the worker to independently supplied settings before a read-only platform check', async (t) => {
  const { base, repo, git, env } = fixture(t)
  writeFileSync(join(repo, 'approved.md'), 'sample')
  git('add', 'approved.md')
  git('commit', '--quiet', '-m', 'start')
  const requests: string[] = []
  let mode = 'ok'
  const server = createServer((req, res) => {
    requests.push(req.method + ' ' + req.url)
    if (
      req.headers.authorization !== 'Bearer ' + env.VIBEONE_RUNNER_TOKEN ||
      mode === 'unauthorized'
    ) {
      res.writeHead(401, { 'content-type': 'application/json' })
      return res.end('private token response')
    }
    if (mode === 'redirect') {
      res.writeHead(307, { location: '/other' })
      return res.end()
    }
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    if (mode === 'big') return res.end(' '.repeat(4096) + 'private response')
    res.end(
      JSON.stringify({
        format: 'io.vibeone.worker-access.v1',
        project: mode === 'project' ? 'OTHER' : 'SHOP',
        origin: mode === 'origin' ? 'https://elsewhere.example' : env.VIBEONE_ORIGIN,
        engines: mode === 'restricted' ? ['claude'] : ['codex', 'claude'],
        readOnly: mode !== 'write',
      }),
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
  })
  const addr = server.address()
  assert(addr && typeof addr === 'object')
  env.VIBEONE_ORIGIN = 'http://127.0.0.1:' + addr.port
  const plan = {
    format: 'io.vibeone.worker.v1',
    project: 'SHOP',
    origin: env.VIBEONE_ORIGIN,
    engines: ['codex'],
    readOnly: true,
    demo: false,
  }
  const file = join(base, 'SHOP.worker.json')
  const cli = promisify(execFile)
  const run = (...args: string[]) =>
    cli(process.execPath, ['--experimental-strip-types', 'apps/runner/main.ts', ...args], {
      env,
      timeout: 15000,
    })
  const denied = (error: Error & { stderr: string; stdout: string; code: number }) => {
    assert.equal(error.code, 1)
    assert.equal(error.stdout, '')
    assert.doesNotMatch(error.stderr, /private|dummy-|http:|vibe-worker-/)
    return true
  }
  for (const patch of [
    { demo: true },
    { project: 'OTHER' },
    { origin: 'https://other.example' },
    { engines: ['codex', 'claude'] },
    { readOnly: undefined },
    { url: 'not allowed' },
  ]) {
    writeFileSync(file, JSON.stringify({ ...plan, ...patch }))
    await assert.rejects(run('--probe', '--from', file), denied)
  }
  writeFileSync(file, ' '.repeat(4097))
  await assert.rejects(run('--probe', '--from', file), denied)
  writeFileSync(file, JSON.stringify(plan))
  const ref = join(base, 'shortcut')
  symlinkSync(file, ref)
  await assert.rejects(run('--probe', '--from', ref), denied)
  await assert.rejects(run('--probe', '--check'), denied)
  await assert.rejects(run('--from', file, '--from', file), denied)
  const pin = createHash('sha256').update(JSON.stringify(plan)).digest('hex')
  await assert.rejects(run('--check', '--plan-sha256', pin), denied)
  await assert.rejects(run('--probe', '--from', file, '--plan-sha256', ''), denied)
  await assert.rejects(run('--from', file, '--plan-sha256', '0'.repeat(64)), denied)
  await assert.rejects(
    run('--probe', '--from', file, '--plan-sha256', pin, '--plan-sha256', pin),
    denied,
  )
  writeFileSync(file, JSON.stringify({ ...plan, readOnly: false }))
  await assert.rejects(run('--from', file, '--plan-sha256', pin), denied)
  writeFileSync(file, JSON.stringify(plan) + '\n')
  await assert.rejects(run('--check', '--from', file, '--plan-sha256', pin), denied)
  writeFileSync(file, JSON.stringify(plan))
  const verified = await run('--check', '--from', file, '--plan-sha256', pin)
  const checked = await run('--check', '--from', file)
  assert.equal(verified.stdout, checked.stdout)
  assert.equal(JSON.parse(checked.stdout).platform, undefined)
  assert.deepEqual(requests, [])
  const result = await run('--probe', '--from', file, '--plan-sha256', pin)
  assert.deepEqual(JSON.parse(result.stdout), {
    project: 'SHOP',
    engines: ['codex'],
    shareDiff: false,
    localCheckout: 'verified',
    platform: 'verified',
    readOnly: true,
  })
  assert.doesNotMatch(result.stdout + result.stderr, /private|dummy-|http:|vibe-worker-/)
  const modes = ['write', 'project', 'origin', 'restricted', 'big', 'unauthorized', 'redirect']
  for (mode of modes) await assert.rejects(run('--probe', '--from', file), denied)
  mode = 'write'
  await assert.rejects(run('--from', file), denied)
  assert.deepEqual(requests, Array(modes.length + 2).fill('GET /api/runners/SHOP/check'))
})
