import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { options } from '../apps/runner/chat/claude.ts'
import { Decisions, answersFor, describe, type Prompt } from '../apps/runner/chat/decisions.ts'
import type { Input } from '../apps/runner/chat/public.ts'

function fixture(t: TestContext): Input {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'vibeone-ask-')))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  return {
    cwd,
    home: cwd,
    key: 'fake',
    prompt: 'review',
    edit: true,
    controller: new AbortController(),
  }
}
function meta(signal = new AbortController().signal) {
  return { signal, toolUseID: randomUUID(), requestId: randomUUID() }
}
const first = {
  header: 'One',
  question: 'Choose a desk?',
  multiSelect: false,
  options: [
    { label: 'A', description: 'A', preview: '<unsafe>' },
    { label: 'B', description: 'B' },
  ],
}
const second = { ...first, question: 'Choose devices?', multiSelect: true }

test('Claude only offers interactive writes with an explicit edit grant, uses no external tools and ignores permission rule suggestions', async (t) => {
  const input = fixture(t)
  assert.equal(options(input).canUseTool, undefined)
  assert.equal(options(input).permissionMode, 'dontAsk')
  const seen: Prompt[] = []
  input.ask = async (prompt) => {
    seen.push(prompt)
    return { id: prompt.id, allow: true }
  }
  const read = options({ ...input, edit: false })
  assert.deepEqual(read.tools, ['Read', 'Glob', 'Grep', 'AskUserQuestion'])
  const write = { file_path: join(input.cwd, 'visible.txt'), content: '此内容绝不进入待办' }
  assert.equal((await read.canUseTool!('Write', write, meta()))?.behavior, 'deny')
  const opts = options(input)
  const gate = opts.canUseTool!
  assert.equal(opts.permissionMode, 'default')
  assert.deepEqual(opts.allowedTools, ['Read', 'Glob', 'Grep'])
  assert.deepEqual(opts.settingSources, [])
  assert.deepEqual(opts.plugins, [])
  assert.deepEqual(opts.mcpServers, {})
  assert.equal(opts.strictMcpConfig, true)
  for (const name of ['Bash', 'WebSearch', 'Task', 'mcp__foo', 'Shell', 'Edit', 'Read']) {
    assert.equal((await gate(name, write, meta()))?.behavior, 'deny')
  }
  for (const source of [
    { agentID: 'nested' },
    { blockedPath: write.file_path },
    { mcpServer: { name: 'other', source: 'local' as const } },
  ]) {
    assert.equal((await gate('Write', write, { ...meta(), ...source }))?.behavior, 'deny')
  }
  for (const file_path of [
    'relative.txt',
    input.cwd,
    join(input.cwd, '.env'),
    join(input.cwd, '.git', 'x'),
    join(input.cwd, '..', 'elsewhere'),
    input.cwd + '/src/../escape',
    join(input.cwd, 'a\nb'),
  ]) {
    assert.equal((await gate('Write', { ...write, file_path }, meta()))?.behavior, 'deny')
  }
  assert.equal((await gate('Write', { ...write, hidden: 'extra' }, meta()))?.behavior, 'deny')
  assert.equal(seen.length, 0)
  const result = await gate('Write', write, { ...meta(), suggestions: [] })
  assert.deepEqual(result, { behavior: 'allow', updatedInput: write })
  assert.deepEqual(seen, [
    {
      tool: 'Write',
      id: seen[0]!.id,
      path: 'visible.txt',
      bytes: Buffer.byteLength(write.content),
      removed: 0,
      all: false,
    },
  ])
  const edit = {
    file_path: write.file_path,
    old_string: '猫',
    new_string: 'kitten',
    replace_all: true,
  }
  assert.deepEqual(await gate('Edit', edit, meta()), { behavior: 'allow', updatedInput: edit })
  assert.deepEqual(seen[1], {
    tool: 'Edit',
    id: seen[1]!.id,
    path: 'visible.txt',
    bytes: 6,
    removed: 3,
    all: true,
  })
})

test('single-use decisions require the same path, unchanged scope and a live callback', async (t) => {
  const input = fixture(t)
  const write = { file_path: join(input.cwd, 'target', 'x'), content: 'exact bytes' }
  const controller = new AbortController()
  for (const reason of ['refuse', 'cancel', 'mismatch', 'answers', 'throw', 'change-path']) {
    const gate = options({
      ...input,
      ask: async ({ id }) => {
        if (reason === 'cancel') controller.abort()
        if (reason === 'throw') throw Error('private SDK detail')
        if (reason === 'change-path') symlinkSync(tmpdir(), join(input.cwd, 'target'), 'dir')
        if (reason === 'answers') return { id, allow: true, answers: [{ text: 'override' }] }
        return { id: reason === 'mismatch' ? randomUUID() : id, allow: reason !== 'refuse' }
      },
    }).canUseTool!
    const result = await gate(
      'Write',
      write,
      meta(reason === 'cancel' ? controller.signal : undefined),
    )
    assert.deepEqual(result, {
      behavior: 'deny',
      message: 'The requested operation was not authorized.',
    })
  }
})

test('question projection omits preview markup and supplied answers, validates each selection and returns pinned SDK string values', async (t) => {
  const input = fixture(t)
  const args = { questions: [first, second], answers: {} }
  const p = describe(input.cwd, false, 'AskUserQuestion', args)!
  assert.ok(p && !JSON.stringify(p).includes('unsafe'))
  for (const q of [
    { ...args, answers: { 'Choose a desk?': 'A' } },
    { ...args, annotations: { a: { notes: 'suggested' } } },
    { questions: [first, first] },
    { questions: [{ ...first, options: [first.options[0], first.options[0]] }] },
  ]) {
    assert.equal(describe(input.cwd, true, 'AskUserQuestion', q), undefined)
  }
  for (const choices of [[1, 1], [2], [0, 1], []]) {
    assert.equal(
      answersFor(p, { id: p.id, allow: true, answers: [{ choices }, { choices: [0] }] }),
      undefined,
    )
  }
  const gate = options({
    ...input,
    ask: async ({ id }) => ({ id, allow: true, answers: [{ text: 'other' }, { choices: [1, 0] }] }),
  }).canUseTool!
  const result = await gate('AskUserQuestion', args, meta())
  assert.equal(result?.behavior, 'allow')
  assert.ok(result?.behavior === 'allow')
  assert.deepEqual(
    { ...(result.updatedInput?.answers as Record<string, string>) },
    { 'Choose a desk?': 'other', 'Choose devices?': 'B, A' },
  )
  assert.deepEqual(args.answers, {})
})

test('parallel SDK callbacks serialize, reject stale replies and stop promptly when cancelled', async (t) => {
  const { controller, cwd } = fixture(t)
  const channel = new Decisions(controller.signal, ['secret'], () => controller.abort())
  const hidden = describe(cwd, false, 'AskUserQuestion', {
    questions: [{ ...first, question: 'secret' }],
  })!
  assert.equal((await channel.ask(hidden, controller.signal)).allow, false)
  const ask = () => describe(cwd, false, 'AskUserQuestion', { questions: [first] })!
  const a = ask(),
    b = ask()
  const one = channel.ask(a, controller.signal),
    two = channel.ask(b, controller.signal)
  await Promise.resolve()
  assert.equal(channel.current, a)
  assert.equal(channel.deliver(b, { id: b.id, allow: true }), false)
  assert.equal(channel.deliver(a, { id: b.id, allow: true }), false)
  assert.equal(channel.deliver(a, { id: a.id, allow: true, answers: [{ choices: [] }] }), false)
  assert.equal(channel.deliver(a, { id: a.id, allow: true, answers: [{ choices: [1] }] }), true)
  assert.equal((await one).allow, true)
  await Promise.resolve()
  assert.equal(channel.current, b)
  assert.equal(channel.deliver(a, { id: a.id, allow: true }), false)
  const three = channel.ask(ask(), controller.signal)
  controller.abort()
  assert.equal((await two).allow, false)
  assert.equal((await three).allow, false)
  assert.equal(channel.current, undefined)
  const next = new AbortController()
  const interrupted = new Decisions(next.signal, [], () => next.abort())
  const call = new AbortController()
  const last = interrupted.ask(ask(), call.signal)
  await Promise.resolve()
  call.abort()
  assert.equal((await last).allow, false)
  assert.equal(next.signal.aborted, true)
})
