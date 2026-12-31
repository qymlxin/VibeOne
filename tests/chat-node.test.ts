import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  readFileSync,
  readdirSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import type { ThreadEvent, CodexOptions, ThreadOptions } from '@openai/codex-sdk'
import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import {
  connect,
  type Host,
  type Finish,
  type Snapshot,
  type Claim,
} from '../apps/runner/chat/host.ts'
import { runTurn, serve } from '../apps/runner/chat/node.ts'
import { allowedPath, settings } from '../apps/runner/chat/settings.ts'
import type { CodexFactory } from '../apps/runner/chat/codex.ts'
import type { ClaudeFactory } from '../apps/runner/chat/claude.ts'

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'chat-node-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const env = {
    CHAT_ORIGIN: 'http://127.0.0.1:4320',
    CHAT_PROJECT: 'VO',
    CHAT_NODE: 'n'.repeat(36),
    CHAT_INSTANCE: 'node-one',
    CHAT_WORKSPACE: join(root, 'work'),
    CHAT_STATE: join(root, 'private'),
    OPENAI_API_KEY: 'x'.repeat(40),
    ANTHROPIC_API_KEY: 'y'.repeat(40),
  }
  mkdirSync(env.CHAT_WORKSPACE)
  const cfg = settings(env)
  const job: Claim = {
    id: randomUUID(),
    sessionId: randomUUID(),
    agentId: 'steward',
    agentName: 'Test',
    role: 'Reviewer',
    engine: 'codex',
    text: 'Hello',
    lease: 'a'.repeat(64),
  }
  const control = new AbortController()
  const receipts: Finish[] = [],
    beats: Snapshot[] = []
  const host: Host = {
    async poll() {
      return null
    },
    async heartbeat(body) {
      beats.push(body)
      return { cancel: false }
    },
    async finish(body) {
      receipts.push(body)
    },
  }
  return { cfg, root, env, job, control, receipts, beats, host }
}

// Let the fake SDK advance after a real heartbeat, independent of runner load.
async function observed(beats: Snapshot[], expected: string) {
  const end = performance.now() + 3000
  while (!beats.some((b) => b.answer === expected) && performance.now() < end) await delay(5)
}

function fakeCodex(stream: (signal: AbortSignal) => AsyncGenerator<ThreadEvent>) {
  const calls: { client: CodexOptions; options: ThreadOptions; context?: string }[] = []
  const codex: CodexFactory = (client) => {
    const open = (options: ThreadOptions, context?: string) => {
      calls.push({ client, options, context })
      return {
        async runStreamed(_prompt: string, { signal }: { signal: AbortSignal }) {
          return { events: stream(signal) }
        },
      }
    }
    return { startThread: (opt) => open(opt), resumeThread: (id, opt) => open(opt, id) }
  }
  return { codex, calls }
}

test('Codex resumes the same SDK home after restart and refuses changed or unrelated bindings', async (t) => {
  const { cfg, env, control, host, job, receipts, beats } = fixture(t)
  let id = randomUUID()
  const fake = fakeCodex(async function* () {
    yield { type: 'thread.started', thread_id: id }
    yield { type: 'item.completed', item: { type: 'reasoning', id: 'r', text: 'private' } }
    yield {
      type: 'item.completed',
      item: { type: 'todo_list', id: 'p', items: [{ text: 'private', completed: true }] },
    }
    yield {
      type: 'item.updated',
      item: {
        type: 'agent_message',
        id: 'm',
        text: 'partial ' + env.OPENAI_API_KEY.slice(0, 20),
        phase: 'partial_answer',
      },
    }
    await observed(beats, 'partial ')
    yield {
      type: 'item.completed',
      item: {
        type: 'agent_message',
        id: 'm',
        text: 'reply ' + env.OPENAI_API_KEY,
        phase: 'final_answer',
      },
    }
    yield {
      type: 'turn.completed',
      usage: {
        input_tokens: 4,
        cache_write_input_tokens: 0,
        reasoning_output_tokens: 0,
        cached_input_tokens: 2,
        output_tokens: 9,
      },
    }
  })
  const context = id
  await runTurn(cfg, job, host, control.signal, fake, 3)
  await runTurn(settings(env), { ...job, context }, host, control.signal, fake, 3)
  assert.equal(fake.calls[1]?.context, context)
  const { client, options } = fake.calls[0]!
  assert.equal(client.env?.CODEX_HOME, fake.calls[1]?.client.env?.CODEX_HOME)
  assert.equal(client.codexPathOverride, undefined)
  assert.equal(client.apiKey, env.OPENAI_API_KEY)
  assert.equal(client.env?.ANTHROPIC_API_KEY, undefined)
  assert.equal(client.env?.CHAT_NODE, undefined)
  assert.equal(options.sandboxMode, 'read-only')
  assert.equal(options.networkAccessEnabled, false)
  assert.ok(beats.some((b) => b.answer === 'partial '))
  assert.doesNotMatch(JSON.stringify({ beats, receipts }), /private|x{10}|y{10}|n{10}/)
  assert.equal(receipts[1]?.answer, 'reply [redacted]')
  assert.deepEqual(receipts[1]?.usage, { input: 4, output: 9 })
  assert.deepEqual(receipts[1]?.steps.at(-1), { kind: 'plan', text: '计划 · 1/1' })
  id = randomUUID()
  await runTurn(cfg, { ...job, context }, host, control.signal, fake)
  assert.equal(receipts.at(-1)?.error, 'context_error')
  assert.equal(receipts.at(-1)?.context, undefined)
  for (const update of [
    { sessionId: randomUUID() },
    { agentId: randomUUID() },
    { context: randomUUID() },
  ]) {
    await runTurn(cfg, { ...job, context, ...update }, host, control.signal, fake)
    assert.equal(receipts.at(-1)?.error, 'context_error')
  }
  assert.equal(fake.calls.length, 3)
  await runTurn(cfg, job, host, control.signal, fake)
  assert.notEqual(fake.calls.at(-1)?.client.env?.CODEX_HOME, client.env?.CODEX_HOME)
  assert.equal(receipts.at(-1)?.context, id)
})

test('Claude streams text only, persists sessions, scopes file tools and closes the stream', async (t) => {
  const { cfg, job, host, control, env, receipts, beats } = fixture(t)
  const id = randomUUID(),
    calls: Options[] = []
  let closes = 0
  const claude: ClaudeFactory = ({ options }) => {
    calls.push(options)
    return {
      close() {
        closes++
      },
      async *[Symbol.asyncIterator]() {
        yield { type: 'system', subtype: 'init', session_id: id } as SDKMessage
        yield {
          type: 'stream_event',
          event: {
            type: 'content_block_delta',
            delta: { type: 'thinking_delta', thinking: 'private' },
          },
        } as SDKMessage
        yield {
          type: 'stream_event',
          event: {
            type: 'content_block_delta',
            delta: { type: 'text_delta', text: 'visible ' + id.slice(0, 12) },
          },
        } as SDKMessage
        yield {
          type: 'assistant',
          message: {
            content: [{ type: 'tool_use', name: 'Read', input: { file_path: 'private' } }],
          },
        } as SDKMessage
        await observed(beats, 'visible ')
        yield {
          type: 'result',
          subtype: 'success',
          session_id: id,
          result: 'done',
          usage: { input_tokens: 23, output_tokens: 10 },
        } as SDKMessage
      },
    }
  }
  job.engine = 'claude'
  await runTurn(cfg, job, host, control.signal, { claude }, 3)
  await runTurn(settings(env), { ...job, context: id }, host, control.signal, { claude })
  assert.equal(closes, 2)
  const opts = calls[0]!
  assert.equal(opts.persistSession, true)
  assert.equal(opts.includePartialMessages, true)
  assert.equal(opts.pathToClaudeCodeExecutable, undefined)
  assert.equal(opts.env?.ANTHROPIC_API_KEY, env.ANTHROPIC_API_KEY)
  assert.equal(opts.env?.OPENAI_API_KEY, undefined)
  assert.equal(opts.env?.CHAT_NODE, undefined)
  assert.deepEqual(opts.tools, ['Read', 'Glob', 'Grep'])
  assert.equal(opts.env?.HOME, calls[1]?.env?.HOME)
  assert.equal(calls[1]?.resume, id)
  // A trailing 'e' alone may also be the start of a random context UUID.
  // Give the adapter a deterministic partial secret and require it to withhold it.
  assert.ok(beats.some((b) => b.answer === 'visible '))
  assert.ok(beats.every((b) => !b.answer.includes(id.slice(0, 12))))
  assert.doesNotMatch(JSON.stringify({ beats, receipts }), /private/)
  assert.deepEqual(receipts.at(-1)?.usage, { input: 23, output: 10 })
  assert.equal(receipts.at(-1)?.status, 'succeeded')
  const edit = settings({ ...env, CHAT_EDIT: '1' })
  await runTurn(edit, job, host, control.signal, { claude })
  assert.deepEqual(calls[2]?.tools, ['Read', 'Glob', 'Grep', 'Edit', 'Write'])
  const hook = calls[2]!.hooks!.PreToolUse![0]!.hooks[0]!
  const check = (path: string) =>
    hook(
      {
        hook_event_name: 'PreToolUse',
        tool_name: 'Edit',
        tool_input: { file_path: path },
      } as Parameters<typeof hook>[0],
      undefined,
      { signal: control.signal },
    )
  assert.deepEqual(await check('src/file.ts'), {})
  for (const path of [
    '../outside',
    '.git/config',
    '.env',
    'credentials.json',
    'keys/private.pem',
  ]) {
    assert.match(JSON.stringify(await check(path)), /deny/)
  }
})

test('quiet SDK work is interrupted on cancellation, loss of lease or shutdown', async (t) => {
  for (const mode of ['cancel', 'lost', 'shutdown'] as const) {
    const { cfg, job, control, host, receipts } = fixture(t)
    let count = 0,
      aborted = false
    host.heartbeat = async () => {
      if (++count === 1) return { cancel: false }
      if (mode === 'lost') throw Error('lease expired')
      if (mode === 'shutdown') control.abort()
      return { cancel: mode === 'cancel' }
    }
    const fake = fakeCodex(async function* (signal) {
      yield { type: 'thread.started', thread_id: randomUUID() }
      await once(signal, 'abort')
      aborted = true
    })
    await runTurn(cfg, job, host, control.signal, fake, 4)
    assert.equal(aborted, true)
    if (mode === 'lost') assert.equal(receipts.length, 0)
    else assert.equal(receipts[0]?.error, mode === 'cancel' ? 'cancelled' : 'offline')
  }
})

test('oversized output and provider errors fail without leaking content or switching engine', async (t) => {
  const { cfg, job, host, control, receipts } = fixture(t)
  const fake = fakeCodex(async function* () {
    yield { type: 'thread.started', thread_id: randomUUID() }
    for (let i = 0; i < 100; i++)
      yield {
        type: 'item.started',
        item: {
          type: 'command_execution',
          status: 'in_progress',
          command: 'private',
          aggregated_output: 'private',
          id: String(i),
        },
      }
    yield {
      type: 'item.completed',
      item: { type: 'agent_message', id: 'a', text: '长'.repeat(50000) },
    }
  })
  await runTurn(cfg, job, host, control.signal, fake)
  assert.equal(receipts[0]?.error, 'limit')
  assert.equal(receipts[0]?.steps.length, 80)
  assert.equal(receipts[0]?.steps.at(-1)?.text, '步骤较多，仅保留前 79 项')
  await runTurn(cfg, job, host, control.signal, {
    codex: () => {
      throw Error('private')
    },
  })
  assert.equal(receipts[1]?.error, 'sdk_error')
  assert.doesNotMatch(JSON.stringify(receipts), /private/)
  host.heartbeat = async () => ({ cancel: true })
  await runTurn(cfg, job, host, control.signal, fake)
  assert.equal(fake.calls.length, 1)
  assert.equal(receipts[2]?.status, 'cancelled')
})

test('configuration rejects unsafe origins, shared credentials, storage overlap and file links', (t) => {
  const { cfg, env, root } = fixture(t)
  for (const overrides of [
    { CHAT_ORIGIN: 'http://example.invalid' },
    { CHAT_ORIGIN: 'https://user@example.invalid' },
    { CHAT_ORIGIN: 'https://example.invalid/path' },
    { CHAT_INSTANCE: 'bad name' },
    { CHAT_EDIT: 'yes' },
    { CHAT_INTERACTIVE: 'yes' },
    { CHAT_STATE: join(env.CHAT_WORKSPACE, 'sdk') },
    { OPENAI_API_KEY: env.CHAT_NODE },
    { ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '' },
  ])
    assert.throws(() => settings({ ...env, ...overrides }))
  assert.equal(readdirSync(cfg.state).length, 0)
  writeFileSync(join(root, 'private.txt'), 'private')
  symlinkSync(join(root, 'private.txt'), join(cfg.workspace, 'link'))
  assert.equal(allowedPath(cfg.workspace, 'link'), false)
  assert.throws(() => settings(env))
  assert.equal(readFileSync(join(root, 'private.txt'), 'utf8'), 'private')
})

test('HTTP polling uses the project node bearer, rejects redirects and never forwards provider credentials', async (t) => {
  const { cfg, control, job, env } = fixture(t)
  const requests: { route: string; auth?: string; body: string }[] = []
  let redirect = false
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    requests.push({ route: req.url!, auth: req.headers.authorization, body })
    if (redirect) {
      res.writeHead(307, { Location: '/forbidden' })
      res.end()
      return
    }
    const route = req.url!.split('/').at(-1)
    res.setHeader('Content-Type', 'application/json')
    res.end(
      JSON.stringify(
        route === 'poll'
          ? job
          : route === 'heartbeat'
            ? { cancel: false }
            : { status: 'succeeded' },
      ),
    )
    if (route === 'finish') control.abort()
  })
  server.listen(0, '127.0.0.1')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const host = connect({ ...cfg, origin: 'http://127.0.0.1:' + address.port })
  const fake = fakeCodex(async function* () {
    yield { type: 'thread.started', thread_id: randomUUID() }
    yield { type: 'item.completed', item: { type: 'agent_message', id: 'a', text: 'ok' } }
    yield {
      type: 'turn.completed',
      usage: {
        input_tokens: 1,
        output_tokens: 1,
        cache_write_input_tokens: 0,
        reasoning_output_tokens: 0,
        cached_input_tokens: 0,
      },
    }
  })
  await serve(cfg, host, control.signal, fake)
  assert.deepEqual(
    requests.map((r) => r.route),
    ['/v1/nodes/VO/poll', '/v1/nodes/VO/heartbeat', '/v1/nodes/VO/finish'],
  )
  assert.ok(requests.every((r) => r.auth === 'Bearer ' + env.CHAT_NODE))
  assert.deepEqual(JSON.parse(requests[0]!.body), {
    instance: 'node-one',
    engines: ['codex', 'claude'],
    inputs: ['effort', 'jpeg'],
  })
  assert.doesNotMatch(JSON.stringify(requests), /x{10}|y{10}/)
  redirect = true
  await assert.rejects(host.poll(new AbortController().signal))
  assert.equal(requests.length, 4)
})

test('Codex replaces public step summaries without leaking paths, commands or slot keys', async (t) => {
  const { cfg, control, job, beats, receipts, host } = fixture(t)
  const fake = fakeCodex(async function* () {
    yield { type: 'thread.started', thread_id: randomUUID() }
    const base = {
      id: 'private-step',
      type: 'command_execution' as const,
      command: 'private-cli',
      aggregated_output: 'private-output',
    }
    yield { type: 'item.started', item: { ...base, status: 'in_progress' } }
    yield { type: 'item.updated', item: { ...base, status: 'in_progress' } }
    yield {
      type: 'item.started',
      item: {
        type: 'todo_list',
        id: 'private-plan',
        items: [{ text: 'private-plan-entry', completed: false }],
      },
    }
    yield {
      type: 'item.updated',
      item: { type: 'agent_message', id: 'm', phase: 'partial_answer', text: 'work!' },
    }
    await observed(beats, 'work!')
    yield { type: 'item.completed', item: { ...base, status: 'completed', exit_code: 0 } }
    yield {
      type: 'item.completed',
      item: {
        type: 'todo_list',
        id: 'private-plan',
        items: [{ text: 'private-plan-entry', completed: true }],
      },
    }
    yield {
      type: 'item.completed',
      item: { ...base, id: 'private-2', status: 'failed', exit_code: 2 },
    }
    yield {
      type: 'item.completed',
      item: { ...base, id: 'private-3', status: 'completed', exit_code: 1 },
    }
    yield {
      type: 'item.completed',
      item: {
        id: 'private-patch',
        type: 'file_change',
        status: 'completed',
        changes: [
          { kind: 'add', path: 'private-a' },
          { kind: 'update', path: 'private-b' },
          { kind: 'update', path: 'private-c' },
          { kind: 'delete', path: 'private-d' },
        ],
      },
    }
    yield {
      type: 'item.completed',
      item: { id: 'p', type: 'file_change', status: 'failed', changes: [] },
    }
    yield {
      type: 'item.completed',
      item: { id: 'c', type: 'agent_message', phase: 'commentary', text: 'private-comment' },
    }
    yield { type: 'item.completed', item: { id: 'r', type: 'reasoning', text: 'private-thought' } }
    yield { type: 'item.completed', item: { id: 'm', type: 'agent_message', text: 'ok!' } }
    yield {
      type: 'turn.completed',
      usage: {
        input_tokens: 3,
        output_tokens: 5,
        cached_input_tokens: 0,
        cache_write_input_tokens: 0,
        reasoning_output_tokens: 0,
      },
    }
  })
  await runTurn(cfg, job, host, control.signal, fake, 3)
  assert.deepEqual(
    beats.find((b) => b.answer === 'work!')?.steps.map((s) => s.text),
    ['Codex', '命令已开始', '计划 · 0/1'],
  )
  assert.deepEqual(
    receipts[0]?.steps.map((s) => s.text),
    [
      'Codex',
      '命令已完成',
      '计划 · 1/1',
      '命令执行失败',
      '命令结束 · 非零退出',
      '文件变更已完成 · 新增 1 · 修改 2 · 删除 1',
      '文件变更未完成',
    ],
  )
  assert.equal(receipts[0]?.status, 'succeeded')
  assert.doesNotMatch(JSON.stringify({ beats, receipts }), /private/)
})

test('Claude projects only matching root tool results and preserves call order', async (t) => {
  const { cfg, control, job, host, receipts } = fixture(t)
  const id = randomUUID()
  const tool = (name: string, key: string) => ({
    type: 'tool_use',
    name,
    id: 'private-' + key,
    input: { file_path: 'private-path' },
  })
  const result = (key: string, is_error = false) => ({
    type: 'tool_result',
    tool_use_id: 'private-' + key,
    is_error,
    content: 'private-output',
  })
  const user = (...content: unknown[]) => ({
    type: 'user',
    message: { content },
    parent_tool_use_id: null,
  })
  const events: unknown[] = [
    { type: 'system', subtype: 'init', session_id: id },
    user(result('stale')),
    {
      type: 'assistant',
      message: {
        content: [
          tool('Read', 'r'),
          tool('Grep', 'g'),
          tool('Glob', 'p'),
          tool('Read', 'stale'),
          tool('Write', 'w'),
          tool('private-tool', 'other'),
        ],
      },
    },
    {
      type: 'assistant',
      message: { content: [tool('Read', 'child')] },
      parent_tool_use_id: 'private-nested',
    },
    { ...user(result('r', true)), isReplay: true },
    { ...user(result('r', true)), isSynthetic: true },
    { ...user(result('r', true)), parent_tool_use_id: 'private-nested' },
    user(result('g', true), result('w'), result('other'), result('child')),
    user(result('r'), result('g')),
    {
      type: 'result',
      subtype: 'success',
      session_id: id,
      result: 'done',
      usage: { input_tokens: 8, output_tokens: 1 },
    },
  ]
  const claude: ClaudeFactory = () => ({
    close() {},
    async *[Symbol.asyncIterator]() {
      for (const e of events) yield e as SDKMessage
    },
  })
  await runTurn(cfg, { ...job, engine: 'claude' }, host, control.signal, { claude })
  assert.deepEqual(
    receipts[0]?.steps.map((s) => s.text),
    ['Claude Code', '读取文件已完成', '查询内容未成功', '已请求匹配文件', '已请求读取文件'],
  )
  assert.doesNotMatch(JSON.stringify(receipts), /private/)
})
