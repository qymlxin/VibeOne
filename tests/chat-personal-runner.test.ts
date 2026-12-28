import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { randomBytes, randomUUID } from 'node:crypto'
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { runTurn, serve } from '../apps/runner/chat/node.ts'
import type { CodexFactory } from '../apps/runner/chat/codex.ts'
import type { ClaudeFactory } from '../apps/runner/chat/claude.ts'
import type { Host, Claim, Finish } from '../apps/runner/chat/host.ts'
import { join } from 'node:path'
import { personalSettings } from '../apps/runner/personal/config.ts'
import { enginesFor, settings } from '../apps/runner/chat/settings.ts'
import { buildSync } from 'esbuild'

test('the CommonJS personal worker can load either official ESM package independently', () => {
  // Inspect compiler metadata only. No SDK code is bundled or run.
  const official = ['@anthropic-ai/claude-agent-sdk', '@openai/codex-sdk']
  const result = buildSync({
    entryPoints: ['apps/runner/chat/node.ts'],
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    bundle: true,
    external: official,
    write: false,
    metafile: true,
  })
  const imports = Object.values(result.metafile.outputs)
    .flatMap((output) => output.imports)
    .filter((item) => official.includes(item.path))
  assert.deepEqual(imports.map((item) => item.path).sort(), official)
  assert.ok(imports.every((item) => item.external && item.kind === 'dynamic-import'))
})

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'vo-worker-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const home = join(root, 'user')
  const data = join(home, 'VibeOne-personal-v1')
  const state = join(data, 'quick-state')
  const workspace = join(data, 'quick-projects', 'VO')
  for (const dir of [state, join(workspace, '.git')])
    mkdirSync(dir, { recursive: true, mode: 0o700 })
  const start = {
    type: 'start',
    project: 'VO',
    worker: randomBytes(32).toString('hex'),
    workspace,
    state,
    codex: true,
  }
  return { home, root, data, start }
}

test('only explicit desktop grants enable a local profile and only for the chosen project', (t) => {
  const { start, home, data } = fixture(t)
  const cfg = personalSettings(start, home)
  assert.equal(cfg.origin, 'http://127.0.0.1:4331')
  assert.equal(cfg.instance, 'personal-desktop')
  assert.equal(cfg.edit, false)
  assert.equal(cfg.interactive, false)
  assert.deepEqual(cfg.keys, {})
  assert.deepEqual(enginesFor(cfg), ['codex'])
  const claudeKey = randomBytes(32).toString('hex')
  assert.deepEqual(enginesFor(personalSettings({ ...start, claudeKey }, home)), ['codex', 'claude'])
  const project = 'P' + 'b'.repeat(32)
  const workspace = join(data, 'quick-projects', project)
  mkdirSync(workspace, { mode: 0o700 })
  const second = personalSettings({ ...start, project, workspace, codex: false, claudeKey }, home)
  assert.deepEqual(enginesFor(second), ['claude'])
  assert.equal(second.project, project)
  for (const change of [
    { type: 'stop' },
    { project: 'other' },
    { project: 'P' + 'A'.repeat(32) },
    { worker: 'A'.repeat(64) },
    { codex: false },
    { codex: 1 },
    { claudeKey: start.worker },
    { claudeKey: 'short' },
    { origin: 'https://example.invalid' },
    { OPENAI_API_KEY: claudeKey },
    { edit: true },
  ])
    assert.throws(() => personalSettings({ ...start, ...change }, home), /invalid/)
  assert.deepEqual(readdirSync(start.state), [])
  // No environment flag can authorize profile authentication for a server node.
  assert.throws(() =>
    settings({
      CHAT_ORIGIN: cfg.origin,
      CHAT_PROJECT: start.project,
      CHAT_INSTANCE: cfg.instance,
      CHAT_NODE: start.worker,
      CHAT_WORKSPACE: start.workspace,
      CHAT_STATE: start.state,
      CHAT_PERSONAL: '1',
    }),
  )
})

test('personal workspace and private state cannot alias or cover home, credentials or another project', (t) => {
  const { start, home, data, root } = fixture(t)
  const external = join(root, 'reviewed')
  mkdirSync(external)
  const git = join(external, '.git')
  const link = join(root, 'link')
  symlinkSync(start.workspace, link)
  for (const workspace of [
    root,
    home,
    data,
    join(data, 'quick-projects'),
    start.state,
    external,
    link,
    start.workspace + '/..',
    'relative',
    '/',
  ]) {
    assert.throws(() => personalSettings({ ...start, workspace }, home), /workspace/)
  }
  for (const state of [home, root, start.workspace, external, link]) {
    assert.throws(() => personalSettings({ ...start, state }, home), /workspace/)
  }
  mkdirSync(git)
  const cfg = personalSettings({ ...start, workspace: external }, home)
  assert.equal(cfg.workspace, external)
  writeFileSync(join(external, '.env'), 'synthetic')
  assert.throws(() => personalSettings({ ...start, workspace: external }, home), /workspace/)
  chmodSync(start.state, 0o755)
  assert.throws(() => personalSettings(start, home), /workspace/)
})

function execution(t: TestContext) {
  const { start, home, root } = fixture(t)
  const controller = new AbortController()
  const config = personalSettings(start, home)
  const job: Claim = {
    id: randomUUID(),
    sessionId: randomUUID(),
    agentId: 'steward',
    agentName: 'Tester',
    role: 'Review',
    text: 'Hello',
    engine: 'codex',
    lease: randomBytes(32).toString('hex'),
  }
  const done: Finish[] = []
  const host: Host = {
    async poll() {
      return null
    },
    async heartbeat() {
      return { cancel: false }
    },
    async finish(result) {
      done.push(result)
    },
  }
  return { start, root, home, controller, config, job, host, done }
}

test('official local Codex mode isolates images, credentials, resumptions and public output', async (t) => {
  const { start, home, controller, job, host, done } = execution(t)
  const claudeKey = randomBytes(32).toString('hex')
  const boot = { ...start, claudeKey }
  const config = personalSettings(boot, home)
  const id = randomUUID()
  let calls = 0,
    imagePath = ''
  const codex: CodexFactory = (client) => {
    assert.deepEqual(Object.keys(client).sort(), ['config', 'env'])
    assert.equal(client.env?.HOME, home)
    assert.deepEqual(Object.keys(client.env ?? {}).sort(), ['HOME', 'LANG', 'PATH'])
    assert.equal(client.config?.model_provider, 'openai')
    assert.equal((client.config?.features as Record<string, unknown>).shell_tool, false)
    const thread: ReturnType<ReturnType<CodexFactory>['startThread']> = {
      async runStreamed(input) {
        calls++
        if (typeof input !== 'string') {
          const image = input.find((i) => i.type === 'local_image')
          if (image?.type === 'local_image') imagePath = image.path
        }
        return {
          events: (async function* () {
            yield { type: 'thread.started' as const, thread_id: id }
            yield {
              type: 'item.completed' as const,
              item: {
                type: 'agent_message' as const,
                id: 'm',
                text: 'Test ' + start.worker + ' ' + claudeKey + ' ' + id + ' ' + home,
              },
            }
            yield {
              type: 'turn.completed' as const,
              usage: {
                input_tokens: 2,
                cached_input_tokens: 0,
                cache_write_input_tokens: 0,
                reasoning_output_tokens: 0,
                output_tokens: 4,
              },
            }
          })(),
        }
      },
    }
    return {
      startThread(opts) {
        assert.equal(opts.workingDirectory, start.workspace)
        assert.equal(opts.approvalPolicy, 'never')
        assert.equal(opts.sandboxMode, 'read-only')
        assert.equal(opts.networkAccessEnabled, false)
        assert.equal(opts.webSearchMode, 'disabled')
        assert.equal(opts.skipGitRepoCheck, undefined)
        return thread
      },
      resumeThread(context) {
        assert.equal(context, id)
        return thread
      },
    }
  }
  await runTurn(config, { ...job, images: ['/9j/2Q=='] }, host, controller.signal, { codex })
  assert.equal(done[0]?.status, 'succeeded')
  assert.equal(done[0]?.answer, 'Test [redacted] [redacted] [redacted] [redacted]')
  assert.ok(imagePath.startsWith(start.state + '/sdk-'))
  assert.throws(() => readdirSync(join(imagePath, '..')))
  assert.deepEqual(readdirSync(home), ['VibeOne-personal-v1'])
  const again = personalSettings({ ...boot, worker: randomBytes(32).toString('hex') }, home)
  await runTurn(again, { ...job, context: id }, host, controller.signal, { codex })
  assert.equal(done[1]?.status, 'succeeded')
  await runTurn(again, { ...job, context: id, agentId: randomUUID() }, host, controller.signal, {
    codex,
  })
  assert.equal(done[2]?.error, 'context_error')
  const operator = settings({
    CHAT_NODE: start.worker,
    CHAT_ORIGIN: again.origin,
    CHAT_PROJECT: again.project,
    CHAT_INSTANCE: again.instance,
    CHAT_WORKSPACE: start.workspace,
    CHAT_STATE: start.state,
    OPENAI_API_KEY: randomBytes(32).toString('hex'),
  })
  await runTurn(operator, { ...job, context: id }, host, controller.signal, { codex })
  assert.equal(done[3]?.error, 'context_error')
  assert.equal(calls, 2)
})

test('Claude requires its explicit key and keeps its session home separate from local Codex', async (t) => {
  const { start, home, controller, job, host, done, config } = execution(t)
  const key = randomBytes(32).toString('hex')
  const claudeJob: Claim = { ...job, engine: 'claude' }
  let calls = 0
  const claude: ClaudeFactory = ({ options }) => {
    calls++
    assert.equal(options.env?.ANTHROPIC_API_KEY, key)
    assert.ok(options.env?.HOME?.startsWith(start.state + '/sdk-'))
    assert.equal(options.env?.OPENAI_API_KEY, undefined)
    assert.equal(options.env?.CODEX_HOME, undefined)
    assert.deepEqual(options.settingSources, [])
    assert.deepEqual(options.tools, ['Read', 'Glob', 'Grep'])
    assert.equal(options.permissionMode, 'dontAsk')
    const id = randomUUID()
    return {
      async *[Symbol.asyncIterator]() {
        yield { type: 'system', subtype: 'init', session_id: id } as never
        yield {
          type: 'result',
          subtype: 'success',
          session_id: id,
          result: 'Hello',
          usage: { input_tokens: 1, output_tokens: 2 },
        } as never
      },
      close() {},
    }
  }
  await runTurn(config, claudeJob, host, controller.signal, { claude })
  assert.equal(done[0]?.error, 'offline')
  const withKey = personalSettings({ ...start, claudeKey: key }, home)
  await runTurn(withKey, claudeJob, host, controller.signal, { claude })
  assert.equal(done[1]?.status, 'succeeded')
  assert.equal(calls, 1)
})

test('the desktop worker stops on lease loss without publishing stale output or retrying', async (t) => {
  const { config, controller, job, host, done } = execution(t)
  let started = false,
    aborted = false,
    polled = 0
  host.poll = async () => {
    polled++
    return job
  }
  host.heartbeat = async () => {
    if (started) throw Error('private grant revoked')
    return { cancel: false }
  }
  const codex: CodexFactory = () => {
    const thread: ReturnType<ReturnType<CodexFactory>['startThread']> = {
      async runStreamed(_, { signal }) {
        return {
          events: (async function* () {
            started = true
            await once(signal, 'abort')
            aborted = true
          })(),
        }
      },
    }
    return { startThread: () => thread, resumeThread: () => thread }
  }
  await assert.rejects(runTurn(config, job, host, controller.signal, { codex }, 5))
  assert.ok(aborted)
  assert.equal(done.length, 0)
  await assert.rejects(serve(config, host, controller.signal, { codex }))
  assert.equal(polled, 1)
  assert.equal(done.length, 0)
})
