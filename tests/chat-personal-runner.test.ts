import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { randomBytes, randomUUID } from 'node:crypto'
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { once, EventEmitter } from 'node:events'
import { runTurn, serve } from '../apps/runner/chat/node.ts'
import type { CodexFactory } from '../apps/runner/chat/codex.ts'
import type { ClaudeFactory } from '../apps/runner/chat/claude.ts'
import { connect, HostError, type Host, type Claim, type Finish } from '../apps/runner/chat/host.ts'
import { join } from 'node:path'
import { supervise, type Parent } from '../apps/runner/personal/channel.ts'
import { personalSettings } from '../apps/runner/personal/config.ts'
import { enginesFor, settings } from '../apps/runner/chat/settings.ts'
import { directoryId } from '../apps/runner/chat/session-roots.ts'
import { detector } from '../clients/desktop/quick/detect.mjs'
import { buildSync } from 'esbuild'

test('the CommonJS personal worker can load either official ESM package independently', () => {
  // Inspect compiler metadata only. No SDK code is bundled or run.
  const official = ['@anthropic-ai/claude-agent-sdk', '@openai/codex-sdk']
  const result = buildSync({
    entryPoints: ['apps/runner/personal/worker.ts'],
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

function syntheticDeveloperKey() {
  return 'sk-ant-api03-' + randomBytes(32).toString('hex')
}

async function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'vo-worker-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const home = join(root, 'user')
  const data = join(home, 'VibeOne-personal-v1')
  const state = join(data, 'quick-state')
  const workspace = join(data, 'quick-projects', 'VO')
  for (const dir of [state, join(workspace, '.git')])
    mkdirSync(dir, { recursive: true, mode: 0o700 })
  const bin = join(home, '.local/bin')
  mkdirSync(bin, { recursive: true })
  // Metadata only. One simulated npm link and one native installation.
  for (const name of ['node', 'claude', 'codex.js'])
    writeFileSync(join(bin, name), 'synthetic', { mode: 0o700 })
  symlinkSync('codex.js', join(bin, 'codex'))
  const { codex, claude } = await detector(home, '', [])()
  assert.ok(codex && claude)
  const commands = { codex, claude }
  const start = {
    type: 'start',
    project: 'VO',
    worker: randomBytes(32).toString('hex'),
    workspace,
    state,
    codex: true,
    executables: { codex },
  }
  return { home, root, data, start, commands }
}

test('only explicit desktop grants enable a local profile and only for the chosen project', async (t) => {
  const { start, home, data, commands } = await fixture(t)
  const cfg = personalSettings(start, home)
  assert.equal(cfg.origin, 'http://127.0.0.1:4331')
  assert.equal(cfg.instance, 'personal-desktop')
  assert.equal(cfg.edit, false)
  assert.equal(cfg.interactive, false)
  assert.deepEqual(cfg.keys, {})
  assert.deepEqual(enginesFor(cfg), ['codex'])
  const claudeKey = syntheticDeveloperKey()
  assert.deepEqual(
    enginesFor(personalSettings({ ...start, executables: commands, claudeKey }, home)),
    ['codex', 'claude'],
  )
  const project = 'P' + 'b'.repeat(32)
  const workspace = join(data, 'quick-projects', project)
  mkdirSync(workspace, { mode: 0o700 })
  const second = personalSettings(
    {
      ...start,
      project,
      workspace,
      codex: false,
      executables: { claude: commands.claude },
      claudeKey,
    },
    home,
  )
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
  for (const executables of [
    {},
    commands,
    { codex: commands.claude },
    { codex: { ...commands.codex, target: start.workspace } },
  ])
    assert.throws(() => personalSettings({ ...start, executables }, home), /sdk/)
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

test('desktop Claude only accepts explicit developer API key formats within bounds', async (t) => {
  const { home, start, commands } = await fixture(t)
  const prefix = 'sk-ant-api03-'
  const ordinary = randomBytes(32).toString('hex')
  for (const claudeKey of [
    prefix.padEnd(32, 'x'),
    prefix.padEnd(4096, 'x'),
    'sk-ant-api7-' + ordinary,
  ]) {
    const config = personalSettings(
      { ...start, codex: false, executables: { claude: commands.claude }, claudeKey },
      home,
    )
    assert.deepEqual(enginesFor(config), ['claude'])
  }
  for (const claudeKey of [
    ordinary,
    prefix.padEnd(31, 'x'),
    prefix.padEnd(4097, 'x'),
    prefix + ordinary + '\n',
    prefix + ordinary + ' ',
    prefix + ordinary + 'é',
    ...['admin', 'oauth', 'api', 'apiA', 'API03'].map((kind) => 'sk-ant-' + kind + '-' + ordinary),
  ]) {
    assert.throws(
      () => personalSettings({ ...start, executables: commands, claudeKey }, home),
      /invalid/,
    )
  }
  // Explicit server deployments retain their existing credential rules.
  const server = settings({
    CHAT_NODE: start.worker,
    CHAT_ORIGIN: 'http://127.0.0.1:4331',
    CHAT_PROJECT: start.project,
    CHAT_INSTANCE: 'standalone',
    CHAT_WORKSPACE: start.workspace,
    CHAT_STATE: start.state,
    ANTHROPIC_API_KEY: ordinary,
  })
  assert.deepEqual(enginesFor(server), ['claude'])
  assert.equal(server.personal, undefined)
})

test('personal workspace and private state cannot alias or cover home, credentials or another project', async (t) => {
  const { start, home, data, root } = await fixture(t)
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

async function execution(t: TestContext) {
  const { start, home, root, commands } = await fixture(t)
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
  return { start, root, home, commands, controller, config, job, host, done }
}

test('official local Codex mode isolates images, credentials, resumptions and public output', async (t) => {
  const { start, home, commands, controller, job, host, done } = await execution(t)
  const claudeKey = syntheticDeveloperKey()
  const boot = { ...start, executables: commands, claudeKey }
  const config = personalSettings(boot, home)
  const id = randomUUID()
  let calls = 0,
    imagePath = ''
  const codex: CodexFactory = (client) => {
    assert.deepEqual(Object.keys(client).sort(), ['codexPathOverride', 'config', 'env'])
    assert.equal(client.codexPathOverride, commands.codex.target)
    const bin = join(home, '.local/bin')
    assert.equal(client.env?.PATH?.split(':')[0], bin)
    assert.ok(!JSON.stringify(client.config?.shell_environment_policy).includes(bin))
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
                text: ['Test', start.worker, claudeKey, id, home, commands.codex.target].join(' '),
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
  assert.equal(done[0]?.answer, 'Test [redacted] [redacted] [redacted] [redacted] [redacted]')
  assert.ok(imagePath.startsWith(start.state + '/sdk-'))
  assert.throws(() => readdirSync(join(imagePath, '..')))
  assert.deepEqual(readdirSync(home).sort(), ['.local', 'VibeOne-personal-v1'])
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
  const { start, home, commands, controller, job, host, done, config } = await execution(t)
  const key = syntheticDeveloperKey()
  const claudeJob: Claim = { ...job, engine: 'claude' }
  let calls = 0
  const claude: ClaudeFactory = ({ options }) => {
    calls++
    assert.equal(options.pathToClaudeCodeExecutable, commands.claude.target)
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
  const withKey = personalSettings({ ...start, executables: commands, claudeKey: key }, home)
  await runTurn(withKey, claudeJob, host, controller.signal, { claude })
  assert.equal(done[1]?.status, 'succeeded')
  assert.equal(calls, 1)
})

test('the desktop worker stops on lease loss without publishing stale output or retrying', async (t) => {
  const { config, controller, job, host, done } = await execution(t)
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

class Port extends EventEmitter implements Parent {
  replies: Parameters<Parent['postMessage']>[0][] = []
  postMessage(reply: Parameters<Parent['postMessage']>[0]) {
    this.replies.push(reply)
  }
  request(data: unknown) {
    this.emit('message', { data })
  }
}

test('the private channel checks only the selected adapters and stops cleanly after cancellation', async (t) => {
  const { start, home, commands } = await fixture(t)
  for (const engines of [['codex'], ['claude'], ['codex', 'claude']]) {
    const port = new Port()
    const checked: string[] = []
    const running = once(port, 'active')
    const signal = new AbortController().signal
    let closed = false
    const exit = supervise(port, home, signal, {
      async available(engine) {
        checked.push(engine)
        return true
      },
      async run(config, control, ready) {
        assert.deepEqual(enginesFor(config), engines)
        assert.deepEqual(port.replies, [])
        ready()
        ready()
        assert.deepEqual(port.replies, [{ type: 'ready' }])
        port.emit('active')
        await once(control, 'abort')
        closed = true
      },
    })
    const message = {
      ...start,
      codex: engines.includes('codex'),
      executables: {
        ...(engines.includes('codex') ? { codex: commands.codex } : {}),
        ...(engines.includes('claude') ? { claude: commands.claude } : {}),
      },
      ...(engines.includes('claude') ? { claudeKey: syntheticDeveloperKey() } : {}),
    }
    port.request(message)
    await running
    port.request({ type: 'stop' })
    assert.equal(await exit, 0)
    assert.ok(closed)
    assert.deepEqual(checked, engines)
    port.request(message)
    assert.deepEqual(port.replies, [{ type: 'ready' }, { type: 'stopped' }])
  }
})

test('a failed check emits only its allowlisted category and never opens a Host connection', async (t) => {
  const { start, home } = await fixture(t)
  for (const [reason, message] of [
    ['invalid', { ...start, endpoint: 'https://untrusted.invalid' }],
    ['invalid', { ...start, extra: start.worker }],
    ['workspace', { ...start, workspace: home }],
    ['sdk', { ...start, executables: {} }],
    [
      'sdk',
      { ...start, executables: { codex: { ...start.executables.codex, path: start.workspace } } },
    ],
    ['sdk', start],
  ] as const) {
    const port = new Port()
    let invoked = false
    const exit = supervise(port, home, new AbortController().signal, {
      async available() {
        return false
      },
      async run() {
        invoked = true
      },
    })
    port.request(message)
    assert.equal(await exit, 1)
    assert.equal(invoked, false)
    assert.deepEqual(port.replies, [{ type: 'error', reason }])
  }
})

test('stop during package loading, a second grant, and loss of the parent fail closed', async (t) => {
  const { start, home } = await fixture(t)
  for (const mode of ['stop', 'repeat', 'close', 'abort', 'host'] as const) {
    const port = new Port()
    const lifetime = new AbortController()
    let runs = 0,
      stopped = false
    const active = once(port, 'active')
    const exit = supervise(port, home, lifetime.signal, {
      async available() {
        return true
      },
      async run(_config, control, ready) {
        ready()
        runs++
        port.emit('active')
        if (mode === 'host') throw new Error(start.worker)
        await once(control, 'abort')
        stopped = true
      },
    })
    port.request(start)
    if (mode === 'stop') {
      port.request({ type: 'stop' })
      assert.equal(await exit, 0)
      assert.equal(runs, 0)
      assert.deepEqual(port.replies, [{ type: 'stopped' }])
      continue
    }
    await active
    assert.equal(runs, 1)
    if (mode === 'repeat') port.request({ ...start, project: 'P' + 'a'.repeat(32) })
    if (mode === 'close') port.emit('close')
    if (mode === 'abort') lifetime.abort()
    assert.equal(await exit, mode === 'abort' ? 0 : 1)
    assert.equal(stopped, mode !== 'host')
    assert.deepEqual(port.replies, [
      { type: 'ready' },
      ...(mode === 'close'
        ? []
        : mode === 'abort'
          ? [{ type: 'stopped' }]
          : [{ type: 'error', reason: mode === 'repeat' ? 'invalid' : 'offline' }]),
    ])
  }
})

test('a rejected first desktop poll fails setup before reporting ready', async (t) => {
  const { start, home } = await fixture(t)
  const port = new Port()
  let polled = false
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    polled = url === 'http://127.0.0.1:4331/v1/nodes/VO/poll'
    return new Response(null, { status: 403 })
  })
  const exit = supervise(port, home, new AbortController().signal)
  port.request(start)
  assert.equal(await exit, 1)
  assert.equal(polled, true)
  assert.deepEqual(port.replies, [{ type: 'error', reason: 'offline' }])
})

test('polling sends only the approved engines and ephemeral worker grant, with abortable reports', async (t) => {
  const { config, job, controller, start } = await execution(t)
  const requests: { url: string; init: RequestInit }[] = []
  let revoked = false
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    requests.push({ url, init })
    if (requests.length === 1) return Response.json({ ...job, engine: 'claude' })
    if (requests.length === 2) return Response.json(null)
    assert.ok(init.signal)
    await once(init.signal, 'abort')
    revoked = true
    throw Error('aborted')
  })
  const host = connect(config, controller.signal)
  await assert.rejects(
    host.poll(controller.signal),
    (error) => error instanceof HostError && error.status === 409,
  )
  assert.equal(await host.poll(controller.signal), null)
  const request = requests[0]!
  assert.equal(request.url, 'http://127.0.0.1:4331/v1/nodes/VO/poll')
  assert.equal(request.init.method, 'POST')
  assert.equal(request.init.redirect, 'error')
  assert.equal(request.init.credentials, 'omit')
  assert.deepEqual(Object.keys(request.init.headers ?? {}).sort(), [
    'Authorization',
    'Content-Type',
  ])
  assert.ok(new Headers(request.init.headers).get('authorization') === 'Bearer ' + start.worker)
  assert.deepEqual(JSON.parse(String(request.init.body)), {
    instance: 'personal-desktop',
    engines: ['codex'],
    inputs: ['effort', 'jpeg'],
  })
  const beat = host.heartbeat({ id: job.id, lease: job.lease, answer: '', steps: [] })
  controller.abort()
  await assert.rejects(beat)
  assert.equal(revoked, true)
  assert.equal(requests.length, 3)
})

test('a changed agent runtime or its Node interpreter blocks the SDK before the next turn', async (t) => {
  let calls = 0
  for (const binary of ['node', 'agent']) {
    const { config, commands, controller, job, host, done } = await execution(t)
    const path = binary === 'node' ? commands.codex.node!.path : commands.codex.target
    renameSync(path, path + '.old')
    writeFileSync(path, 'replacement', { mode: 0o700 })
    await runTurn(config, job, host, controller.signal, {
      codex() {
        calls++
        throw Error('must not launch')
      },
    })
    assert.equal(calls, 0)
    assert.equal(done.at(-1)?.error, 'offline')
  }
})

test('identity is rechecked after preparing attachments before the first SDK stream', async (t) => {
  const { config, commands, controller, job, host, done } = await execution(t)
  let started = false,
    streamed = false
  const prepare = () => {
    started = true
    chmodSync(commands.codex.target, 0o600)
    return {
      async runStreamed() {
        streamed = true
        throw Error('must not launch')
      },
    }
  }
  await runTurn(config, { ...job, images: ['/9j/2Q=='] }, host, controller.signal, {
    codex: () => ({ startThread: prepare, resumeThread: prepare }),
  })
  assert.equal(started, true)
  assert.equal(streamed, false)
  assert.equal(done.at(-1)?.error, 'offline')
})

test('a replaced Git directory or a parent cancellation cannot start an SDK turn', async (t) => {
  const { config, controller, job, start, host, done } = await execution(t)
  const git = join(start.workspace, '.git')
  renameSync(git, join(start.workspace, 'previous'))
  mkdirSync(git)
  let opened = false
  const providers = {
    codex() {
      opened = true
      throw Error('unexpected')
    },
  }
  await runTurn(config, job, host, controller.signal, providers)
  assert.equal(done[0]?.error, 'offline')
  controller.abort()
  await runTurn(config, job, host, controller.signal, providers)
  assert.equal(opened, false)
  assert.equal(done.length, 1)
})

test('a synthetic SDK context cannot carry another engine key or worker grant to the Host', async (t) => {
  const { start, home, commands, job, controller, host, done } = await execution(t)
  const claudeKey = syntheticDeveloperKey()
  const cfg = personalSettings({ ...start, executables: commands, claudeKey }, home)
  for (const id of [start.worker, 'context-' + claudeKey]) {
    const codex: CodexFactory = () => {
      const thread: ReturnType<ReturnType<CodexFactory>['startThread']> = {
        async runStreamed() {
          return {
            events: (async function* () {
              yield { type: 'thread.started' as const, thread_id: id }
            })(),
          }
        },
      }
      return { startThread: () => thread, resumeThread: () => thread }
    }
    await runTurn(cfg, job, host, controller.signal, { codex })
    assert.ok(!done.at(-1)?.context)
    assert.equal(done.at(-1)?.error, 'context_error')
  }
})

async function writableCheckout(t: TestContext) {
  const context = await execution(t)
  const workspace = join(context.root, 'reviewed')
  mkdirSync(join(workspace, '.git'), { recursive: true })
  const boot = { ...context.start, workspace, writeScope: scopeFor(workspace) }
  return { ...context, boot, workspace }
}

function scopeFor(workspace: string) {
  return { root: directoryId(workspace), git: directoryId(join(workspace, '.git')) }
}

test('write consent must identify this external checkout and its repository at launch and on each turn', async (t) => {
  const { boot, start, home, commands, workspace, controller, job, host, done } =
    await writableCheckout(t)
  const { root, git } = boot.writeScope
  for (const writeScope of [
    true,
    null,
    {},
    { root },
    { root, git, edit: true },
    { root: '*', git },
  ])
    assert.throws(() => personalSettings({ ...boot, writeScope }, home), /invalid/)
  for (const writeScope of [
    { root: git, git },
    { root, git: root },
  ])
    assert.throws(() => personalSettings({ ...boot, writeScope }, home), /workspace/)
  assert.throws(
    () => personalSettings({ ...start, writeScope: scopeFor(start.workspace) }, home),
    /workspace/,
  )
  const privateRoot = join(home, 'VibeOne-local-v1', 'data')
  mkdirSync(join(privateRoot, '.git'), { recursive: true })
  assert.throws(
    () =>
      personalSettings(
        { ...boot, workspace: privateRoot, writeScope: scopeFor(privateRoot) },
        home,
      ),
    /workspace/,
  )

  const claudeOnly = {
    ...boot,
    codex: false,
    executables: { claude: commands.claude },
    claudeKey: syntheticDeveloperKey(),
  }
  const cfg = personalSettings(claudeOnly, home)
  renameSync(join(workspace, '.git'), join(workspace, 'previous'))
  mkdirSync(join(workspace, '.git'))
  assert.throws(() => personalSettings(claudeOnly, home), /workspace/)
  await runTurn(cfg, { ...job, engine: 'claude' }, host, controller.signal, {
    claude() {
      throw Error('must not launch')
    },
  })
  assert.equal(done[0]?.error, 'offline')
})

test('personal Codex writes use the SDK workspace sandbox, isolate access modes and report counts', async (t) => {
  const { boot, start, home, workspace, job, host, controller, done } = await writableCheckout(t)
  const write = personalSettings(boot, home)
  const read = personalSettings({ ...start, workspace }, home)
  assert.equal(write.edit, true)
  assert.equal(write.interactive, false)
  const modes: string[] = []
  const codex: CodexFactory = (options) => {
    assert.deepEqual(options.config?.sandbox_workspace_write, {
      writable_roots: [],
      exclude_slash_tmp: true,
      exclude_tmpdir_env_var: true,
      network_access: false,
    })
    assert.deepEqual(options.config?.mcp_servers, {})
    assert.equal((options.config?.features as Record<string, unknown>).shell_tool, false)
    assert.equal(options.apiKey, undefined)
    assert.deepEqual(Object.keys(options.env ?? {}).sort(), ['HOME', 'LANG', 'PATH'])
    return {
      startThread(opts) {
        assert.equal(opts.workingDirectory, workspace)
        assert.equal(opts.approvalPolicy, 'never')
        assert.equal(opts.additionalDirectories, undefined)
        assert.equal(opts.skipGitRepoCheck, undefined)
        assert.equal(opts.networkAccessEnabled, false)
        assert.equal(opts.webSearchMode, 'disabled')
        modes.push(opts.sandboxMode!)
        return {
          async runStreamed() {
            return {
              events: (async function* () {
                yield { type: 'thread.started' as const, thread_id: randomUUID() }
                if (opts.sandboxMode === 'workspace-write')
                  yield {
                    type: 'item.completed' as const,
                    item: {
                      type: 'file_change' as const,
                      id: '1',
                      status: 'completed' as const,
                      changes: [{ kind: 'update' as const, path: join(workspace, 'private.txt') }],
                    },
                  }
                yield {
                  type: 'item.completed' as const,
                  item: { type: 'agent_message' as const, id: '2', text: 'ok' },
                }
                yield {
                  type: 'turn.completed' as const,
                  usage: {
                    input_tokens: 2,
                    cached_input_tokens: 0,
                    cache_write_input_tokens: 0,
                    reasoning_output_tokens: 0,
                    output_tokens: 1,
                  },
                }
              })(),
            }
          },
        }
      },
      resumeThread() {
        throw Error('must not resume')
      },
    }
  }
  for (const [first, next] of [
    [write, read],
    [read, write],
  ] as const) {
    const turn = { ...job, sessionId: randomUUID() }
    await runTurn(first, turn, host, controller.signal, { codex })
    const result = done.at(-1)!
    assert.equal(result.status, 'succeeded')
    assert.ok(result.context)
    if (first.edit)
      assert.deepEqual(result.steps.at(-1), { kind: 'tool', text: '文件变更已完成 · 修改 1' })
    assert.ok(!JSON.stringify(result).includes('private.txt'))
    await runTurn(next, { ...turn, context: result.context }, host, controller.signal, { codex })
    assert.equal(done.at(-1)?.error, 'context_error')
  }
  assert.deepEqual(modes, ['workspace-write', 'read-only'])
})

test('personal Claude requires a separate in-chat answer for each SDK write and discloses only metadata', async (t) => {
  const { boot, home, commands, workspace, job, host, done, controller } = await writableCheckout(t)
  const cfg = personalSettings(
    { ...boot, executables: commands, claudeKey: syntheticDeveloperKey() },
    home,
  )
  const turn: Claim = { ...job, engine: 'claude' }
  const requests: unknown[] = []
  host.heartbeat = async ({ request }) => {
    if (!request) return { cancel: false }
    requests.push(request)
    return { cancel: false, decision: { id: request.id, allow: requests.length === 2 } }
  }
  let calls = 0
  const outcomes: string[] = []
  const claude: ClaudeFactory = ({ options }) => {
    calls++
    assert.equal(options.permissionMode, 'default')
    assert.deepEqual(options.tools, ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'AskUserQuestion'])
    assert.deepEqual(options.allowedTools, ['Read', 'Glob', 'Grep'])
    const gate = options.canUseTool!
    const id = randomUUID()
    return {
      async *[Symbol.asyncIterator]() {
        yield { type: 'system', subtype: 'init', session_id: id } as never
        for (const file of ['../outside.txt', 'visible.txt', 'visible.txt']) {
          const response = await gate(
            'Write',
            { file_path: join(workspace, file), content: 'private' },
            { signal: controller.signal, toolUseID: randomUUID(), requestId: randomUUID() },
          )
          outcomes.push(response!.behavior)
        }
        yield {
          type: 'result',
          subtype: 'success',
          session_id: id,
          result: 'ok',
          usage: { input_tokens: 3, output_tokens: 1 },
        } as never
      },
      close() {},
    }
  }
  await runTurn({ ...cfg, interactive: false }, turn, host, controller.signal, { claude }, 5)
  assert.equal(done[0]?.error, 'offline')
  assert.equal(calls, 0)
  await runTurn(cfg, turn, host, controller.signal, { claude }, 5)
  assert.equal(done[1]?.status, 'succeeded')
  assert.deepEqual(outcomes, ['deny', 'deny', 'allow'])
  assert.equal(requests.length, 2)
  const ids = new Set()
  for (const request of requests) {
    const { id, ...details } = request as Record<string, unknown>
    ids.add(id)
    assert.deepEqual(details, {
      tool: 'Write',
      path: 'visible.txt',
      bytes: 7,
      removed: 0,
      all: false,
    })
  }
  assert.equal(ids.size, 2)
})
