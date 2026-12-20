import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import {
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { ThreadEvent, ThreadOptions } from '@openai/codex-sdk'
import type { ClaudeFactory } from '../apps/runner/chat/claude.ts'
import type { CodexFactory } from '../apps/runner/chat/codex.ts'
import type { Claim, Finish, Host } from '../apps/runner/chat/host.ts'
import { runTurn } from '../apps/runner/chat/node.ts'
import { settings } from '../apps/runner/chat/settings.ts'

function fixture(t: TestContext) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'vo-session-roots-')))
  t.after(() => rmSync(base, { recursive: true }))
  const [work, docs, api] = ['default', 'docs 中文', 'api'].map((p) => join(base, p)) as [
    string,
    string,
    string,
  ]
  for (const path of [work, docs, api]) mkdirSync(path)
  const policy = join(base, 'bindings.json')
  const first = randomUUID(),
    second = randomUUID()
  const write = (entries: unknown) =>
    writeFileSync(policy, JSON.stringify(entries), { mode: 0o600 })
  write([
    [first.toUpperCase(), docs],
    [second, api],
  ])
  const env = {
    CHAT_ORIGIN: 'http://127.0.0.1:4320',
    CHAT_PROJECT: 'VO',
    CHAT_INSTANCE: 'synthetic',
    CHAT_WORKSPACE: work,
    CHAT_SESSION_ROOTS: policy,
    CHAT_STATE: join(base, 'private'),
    CHAT_NODE: randomUUID(),
    OPENAI_API_KEY: randomUUID(),
    ANTHROPIC_API_KEY: randomUUID(),
  }
  const job: Claim = {
    id: randomUUID(),
    sessionId: first,
    agentId: 'steward',
    role: 'Reviewer',
    agentName: 'Test',
    engine: 'codex',
    text: 'Review',
    lease: 'a'.repeat(64),
  }
  const calls: { cwd?: string; home?: string; resume?: string; env: unknown; tools?: unknown }[] =
    []
  const codex: CodexFactory = (client) => {
    const open = (options: ThreadOptions, resume?: string) => {
      calls.push({
        cwd: options.workingDirectory,
        home: client.env?.CODEX_HOME,
        resume,
        env: client.env,
        tools: options.sandboxMode,
      })
      async function* events(): AsyncGenerator<ThreadEvent> {
        yield { type: 'thread.started', thread_id: resume ?? randomUUID() }
        yield { type: 'item.completed', item: { type: 'agent_message', id: 'reply', text: 'OK' } }
        yield {
          type: 'turn.completed',
          usage: {
            input_tokens: 1,
            output_tokens: 2,
            cache_write_input_tokens: 0,
            cached_input_tokens: 0,
            reasoning_output_tokens: 0,
          },
        }
      }
      return {
        async runStreamed() {
          return { events: events() }
        },
      }
    }
    return { startThread: open, resumeThread: (context, options) => open(options, context) }
  }
  const claude: ClaudeFactory = ({ options }) => {
    calls.push({
      cwd: options.cwd,
      home: options.env?.HOME,
      resume: options.resume,
      env: options.env,
      tools: options.tools,
    })
    const id = options.resume ?? randomUUID()
    return {
      close() {},
      async *[Symbol.asyncIterator]() {
        yield { type: 'system', subtype: 'init', session_id: id } as SDKMessage
        yield {
          type: 'result',
          subtype: 'success',
          session_id: id,
          is_error: false,
          result: 'OK',
          usage: { input_tokens: 1, output_tokens: 2 },
        } as SDKMessage
      },
    }
  }
  const receipts: Finish[] = []
  const host: Host = {
    async poll() {
      return null
    },
    async heartbeat() {
      return { cancel: false }
    },
    async finish(result) {
      receipts.push(result)
    },
  }
  async function run(cfg = settings(env), changes: Partial<Claim> = {}) {
    const before = receipts.length
    await runTurn(cfg, { ...job, ...changes }, host, new AbortController().signal, {
      codex,
      claude,
    })
    assert.equal(receipts.length, before + 1)
    return receipts.at(-1)!
  }
  return {
    env,
    job,
    base,
    docs,
    api,
    first,
    second,
    write,
    policy,
    run,
    calls,
    receipts,
    host,
    claude,
  }
}

test('both SDKs use a single selected checkout per conversation and retain private homes on restart', async (t) => {
  const { env, docs, api, run, second, calls, receipts, base } = fixture(t)
  const cfg = settings(env)
  const initial = await run(cfg)
  assert.equal(initial.status, 'succeeded')
  const alternate = { sessionId: second, engine: 'claude' as const }
  const claude = await run(cfg, alternate)
  await run(cfg, { sessionId: randomUUID() })
  assert.deepEqual(
    calls.map((x) => x.cwd),
    [docs, api, env.CHAT_WORKSPACE],
  )
  assert.equal(calls[0]?.tools, 'read-only')
  assert.deepEqual(calls[1]?.tools, ['Read', 'Glob', 'Grep'])
  assert.doesNotMatch(
    JSON.stringify(calls.map((c) => c.env)),
    /CHAT_SESSION_ROOTS|CHAT_NODE|CHAT_WORKSPACE/,
  )
  assert.ok(!JSON.stringify(calls[0]).includes(env.ANTHROPIC_API_KEY))
  assert.ok(!JSON.stringify(calls[1]).includes(env.OPENAI_API_KEY))
  assert.ok(!JSON.stringify(receipts).includes(base))
  const restarted = settings(env)
  await run(restarted, { context: initial.context })
  await run(restarted, { ...alternate, context: claude.context })
  assert.equal(calls[3]?.home, calls[0]?.home)
  assert.equal(calls[4]?.home, calls[1]?.home)
  assert.equal(calls[3]?.resume, initial.context)
  assert.equal(calls[4]?.resume, claude.context)
  await run(restarted, { agentId: randomUUID() })
  await run(restarted)
  assert.deepEqual(
    calls.slice(5).map((c) => c.cwd),
    [docs, docs],
  )
  assert.equal(new Set(calls.map((c) => c.home)).size, 5)
  const changed = settings({ ...env, CHAT_EDIT: '1' })
  assert.equal((await run(changed, { context: initial.context })).error, 'context_error')
  assert.equal(calls.length, 7)
})

test('missing, duplicate, nested, linked and non-private configuration fails closed', (t) => {
  const { env, docs, api, first, second, write, policy, base } = fixture(t)
  const child = join(docs, 'child')
  mkdirSync(child)
  const alias = join(base, 'alias')
  symlinkSync(api, alias)
  const tooMany = Array.from({ length: 33 }, (_, n) => {
    const path = join(base, 'dir' + n)
    mkdirSync(path)
    return [randomUUID(), path]
  })
  for (const bad of [
    null,
    {},
    [['not-a-session', docs]],
    [[first, docs, 'extra']],
    [[first, 123]],
    [[first, 'relative']],
    [
      [first, docs],
      [first.toUpperCase(), api],
    ],
    [
      [first, docs],
      [second, docs],
    ],
    [
      [first, docs],
      [second, child],
    ],
    [[first, env.CHAT_WORKSPACE]],
    [[first, alias]],
    [[first, join(base, 'missing')]],
    tooMany,
  ]) {
    write(bad)
    assert.throws(() => settings(env))
  }
  write([[first, docs]])
  assert.throws(() => settings({ ...env, CHAT_STATE: join(docs, 'storage') }))
  for (const path of [join(docs, 'policy'), join(env.CHAT_WORKSPACE, 'policy')]) {
    writeFileSync(path, JSON.stringify([[first, docs]]), { mode: 0o600 })
    assert.throws(() => settings({ ...env, CHAT_SESSION_ROOTS: path }))
  }
  const link = join(base, 'link')
  symlinkSync(policy, link)
  assert.throws(() => settings({ ...env, CHAT_SESSION_ROOTS: link }))
  assert.throws(() => settings({ ...env, CHAT_SESSION_ROOTS: '' }))
  assert.throws(() => settings({ ...env, CHAT_SESSION_ROOTS: 'bindings.json' }))
  linkSync(policy, join(base, 'copy'))
  assert.throws(() => settings(env))
  unlinkSync(join(base, 'copy'))
  if (process.getuid) {
    chmodSync(policy, 0o644)
    assert.throws(() => settings(env))
    chmodSync(policy, 0o600)
  }
  writeFileSync(policy, '[]' + ' '.repeat(65536))
  assert.throws(() => settings(env))
  write([[first, docs]])
  writeFileSync(join(docs, '.env'), 'synthetic')
  assert.throws(() => settings(env))
})

test('removal, remapping, and same-name checkout replacement cannot move a pinned session', async (t) => {
  const { env, run, first, docs, api, calls, write } = fixture(t)
  const initial = settings(env)
  const { context } = await run(initial)
  assert.ok(context)
  write([[first, api]])
  assert.equal((await run(initial)).error, 'offline')
  for (const cfg of [settings(env), settings({ ...env, CHAT_SESSION_ROOTS: undefined })]) {
    for (const changes of [{ context }, { agentId: randomUUID() }, {}]) {
      assert.equal((await run(cfg, changes)).error, 'context_error')
    }
  }
  write([[first, docs]])
  const restored = settings(env)
  assert.equal((await run(restored, { context })).status, 'succeeded')
  renameSync(docs, docs + '-old')
  mkdirSync(docs)
  assert.equal((await run(restored, { context })).error, 'offline')
  assert.equal((await run(settings(env), { context })).error, 'context_error')
  assert.equal(calls.length, 2)
})

test('legacy continuation must authenticate its old directory before the first pin is written', async (t) => {
  const { env, job, run, calls } = fixture(t)
  const cfg = settings(env)
  const context = randomUUID()
  const prefix = [
    cfg.origin,
    cfg.project,
    cfg.instance,
    cfg.workspace,
    cfg.edit,
    job.sessionId,
    job.agentId,
    job.engine,
    context,
  ]
  const index = createHash('sha256').update(JSON.stringify(prefix)).digest('hex')
  const home = join(cfg.state, 'sdk-abc123')
  mkdirSync(home, { mode: 0o700 })
  writeFileSync(join(cfg.state, index), 'sdk-abc123', { mode: 0o600 })
  assert.equal((await run(cfg, { context })).error, 'context_error')
  assert.ok(!readdirSync(cfg.state).some((f) => f.startsWith('root-')))
  const prior = settings({ ...env, CHAT_SESSION_ROOTS: undefined })
  assert.equal((await run(prior, { context })).status, 'succeeded')
  assert.equal(calls[0]?.home, home)
  assert.equal(calls[0]?.cwd, env.CHAT_WORKSPACE)
  assert.equal((await run(cfg)).error, 'context_error')
})

test('changed policy blocks lease admission and interrupts a quiet SDK stream', async (t) => {
  const { env, job, write, run, calls, host, receipts, claude, docs, first } = fixture(t)
  const cfg = settings(env)
  host.heartbeat = async () => {
    write([])
    return { cancel: false }
  }
  assert.equal((await run(cfg)).error, 'offline')
  assert.equal(calls.length, 0)
  write([[first, docs]])
  const fresh = settings(env)
  host.heartbeat = async () => ({ cancel: false })
  let stopped = false
  const codex: CodexFactory = () => {
    const startThread = () => ({
      async runStreamed(_prompt: string, { signal }: { signal: AbortSignal }) {
        return {
          events: (async function* (): AsyncGenerator<ThreadEvent> {
            yield { type: 'thread.started', thread_id: randomUUID() }
            write([])
            await once(signal, 'abort')
            stopped = true
          })(),
        }
      },
    })
    return { startThread, resumeThread: startThread }
  }
  await runTurn(fresh, job, host, new AbortController().signal, { codex, claude }, 5)
  assert.equal(stopped, true)
  assert.equal(receipts.at(-1)?.error, 'offline')
})

test('check mode validates bindings without printing keys, paths or session IDs', (t) => {
  const { env } = fixture(t)
  const text = execFileSync(
    process.execPath,
    ['--experimental-strip-types', 'apps/runner/chat/main.ts', '--check'],
    { env, encoding: 'utf8' },
  )
  assert.deepEqual(JSON.parse(text), {
    project: env.CHAT_PROJECT,
    instance: env.CHAT_INSTANCE,
    engines: ['codex', 'claude'],
    edit: false,
  })
  assert.deepEqual(readdirSync(env.CHAT_STATE), [])
})

test('unsafe files appearing during admission and replaced private state prevent SDK startup', async (t) => {
  const { env, docs, run, host, calls, policy } = fixture(t)
  const config = settings(env)
  const sensitive = join(docs, '.env')
  host.heartbeat = async () => {
    writeFileSync(sensitive, 'fixture')
    return { cancel: false }
  }
  assert.equal((await run(config)).error, 'offline')
  unlinkSync(sensitive)
  host.heartbeat = async () => ({ cancel: false })
  renameSync(env.CHAT_STATE, env.CHAT_STATE + '-original')
  mkdirSync(env.CHAT_STATE, { mode: 0o700 })
  assert.equal((await run(config)).error, 'offline')
  const reloaded = settings(env)
  unlinkSync(policy)
  assert.equal((await run(reloaded)).error, 'offline')
  assert.equal(calls.length, 0)
  assert.deepEqual(readdirSync(env.CHAT_STATE), [])
})
