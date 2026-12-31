import type {
  HookCallback,
  CanUseTool,
  Options,
  SDKMessage,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk'
import { answersFor, describe } from './decisions.ts'
import { isAbsolute } from 'node:path'
import { allowedPath, environment, Failure, type InstalledCommand } from './settings.ts'
import type { Input, Output } from './public.ts'

const load = () => import('@anthropic-ai/claude-agent-sdk')
export async function publicApiAvailable() {
  return typeof (await load()).query === 'function'
}

export type ClaudeFactory = (args: {
  prompt: string | AsyncIterable<SDKUserMessage>
  options: Options
}) => AsyncIterable<SDKMessage> & { close(): void }
function permission(input: Input): CanUseTool {
  return async (tool, raw, { signal, mcpServer, agentID, blockedPath }) => {
    const denied = {
      behavior: 'deny' as const,
      message: 'The requested operation was not authorized.',
    }
    if (
      !input.ask ||
      mcpServer ||
      agentID ||
      blockedPath ||
      signal.aborted ||
      input.controller.signal.aborted
    )
      return denied
    try {
      const args = structuredClone(raw)
      const prompt = describe(input.cwd, input.edit, tool, args)
      if (!prompt) return denied
      const reply = await input.ask(prompt, signal)
      if (
        signal.aborted ||
        input.controller.signal.aborted ||
        !reply.allow ||
        reply.id !== prompt.id
      )
        return denied
      if (prompt.tool === 'AskUserQuestion') {
        const answers = answersFor(prompt, reply)
        return answers ? { behavior: 'allow', updatedInput: { ...args, answers } } : denied
      }
      if (reply.answers || !allowedPath(input.cwd, args.file_path)) return denied
      return { behavior: 'allow', updatedInput: args }
    } catch {
      return denied
    }
  }
}
type ClaudeInput = Input & { command?: InstalledCommand }
export function options(input: ClaudeInput): Options {
  const tools = ['Read', 'Glob', 'Grep']
  if (input.edit) tools.push('Edit', 'Write')
  if (input.ask) tools.push('AskUserQuestion')
  const boundary: HookCallback = async (event) => {
    if (event.hook_event_name !== 'PreToolUse') return {}
    const args = event.tool_input as { path?: unknown; file_path?: unknown; pattern?: unknown }
    if (input.ask && ['AskUserQuestion', 'Edit', 'Write'].includes(event.tool_name)) {
      const projected = args && describe(input.cwd, input.edit, event.tool_name, args)
      return {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: projected ? 'ask' : 'deny',
          permissionDecisionReason: projected
            ? 'Confirmation is required.'
            : 'Outside the approved scope.',
        },
      }
    }
    const search = event.tool_name === 'Glob' || event.tool_name === 'Grep'
    const file = search ? (args?.path ?? '.') : args?.file_path
    if (
      tools.includes(event.tool_name) &&
      allowedPath(input.cwd, file) &&
      (event.tool_name !== 'Glob' ||
        (typeof args?.pattern === 'string' &&
          !isAbsolute(args.pattern) &&
          !args.pattern.includes('..') &&
          allowedPath(input.cwd, args.pattern)))
    )
      return {}
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: 'Outside the approved workspace',
      },
    }
  }
  return {
    cwd: input.cwd,
    ...(input.effort ? { effort: input.effort } : {}),
    ...(input.command ? { pathToClaudeCodeExecutable: input.command.path } : {}),
    env: { ...environment(input.home, input.command?.nodeBin), ANTHROPIC_API_KEY: input.key },
    tools,
    allowedTools: input.ask ? ['Read', 'Glob', 'Grep'] : tools,
    permissionMode: input.ask ? 'default' : 'dontAsk',
    ...(input.ask ? { canUseTool: permission(input) } : {}),
    settingSources: [],
    skills: [],
    plugins: [],
    strictMcpConfig: true,
    mcpServers: {},
    hooks: { PreToolUse: [{ hooks: [boundary] }] },
    persistSession: true,
    includePartialMessages: true,
    ...(input.context ? { resume: input.context } : {}),
    abortController: input.controller,
    maxTurns: 32,
  }
}
async function* messages(input: Input): AsyncGenerator<SDKUserMessage> {
  input.controller.signal.throwIfAborted()
  yield {
    type: 'user',
    parent_tool_use_id: null,
    message: {
      role: 'user',
      content: [
        { type: 'text', text: input.prompt },
        ...(input.images ?? []).map((data) => ({
          type: 'image' as const,
          source: { type: 'base64' as const, media_type: 'image/jpeg' as const, data },
        })),
      ],
    },
  }
}

export async function claude(input: ClaudeInput, output: Output, run?: ClaudeFactory) {
  run ??= (await load()).query
  input.controller.signal.throwIfAborted()
  input.command?.verify()
  const stream = run({
    prompt: input.images || input.ask ? messages(input) : input.prompt,
    options: options(input),
  })
  const labels = new Map([
    ['Read', '读取文件'],
    ['Glob', '匹配文件'],
    ['Grep', '查询内容'],
  ])
  if (input.edit) {
    labels.set('Write', '写入文件')
    labels.set('Edit', '编辑文件')
  }
  if (input.ask) labels.set('AskUserQuestion', '询问用户')
  const tools = new Map<string, string>()
  let started = false,
    completed = false,
    partial = ''
  try {
    for await (const message of stream) {
      input.controller.signal.throwIfAborted()
      if (message.type === 'system' && message.subtype === 'init') {
        output.bind(message.session_id)
        started = true
        output.step('notice', 'Claude Code')
      } else if (message.type === 'stream_event' && !message.parent_tool_use_id) {
        if (!started) throw new Failure('context_error')
        if (message.event.type === 'message_start') partial = ''
        if (
          message.event.type === 'content_block_delta' &&
          message.event.delta.type === 'text_delta'
        ) {
          partial += message.event.delta.text
          output.answer(partial)
        }
      } else if (message.type === 'assistant' && !message.parent_tool_use_id) {
        if (!started || message.error)
          throw new Failure(!started && input.context ? 'context_error' : 'sdk_error')
        for (const block of message.message.content) {
          if (block.type !== 'tool_use') continue
          const label = labels.get(block.name)
          if (!label) continue
          const id = block.id
          const track =
            typeof id === 'string' && id.length > 0 && id.length <= 200 && tools.size < 80
          if (track) tools.set(id, label)
          output.step('tool', '已请求' + label, track ? 'claude.' + id : undefined)
        }
      } else if (
        message.type === 'user' &&
        started &&
        !message.parent_tool_use_id &&
        !message.isSynthetic &&
        !('isReplay' in message && message.isReplay) &&
        Array.isArray(message.message.content)
      ) {
        for (const block of message.message.content) {
          if (block.type !== 'tool_result') continue
          const label = tools.get(block.tool_use_id)
          if (!label) continue
          tools.delete(block.tool_use_id)
          output.step(
            'tool',
            label + (block.is_error ? '未成功' : '已完成'),
            'claude.' + block.tool_use_id,
          )
        }
      } else if (message.type === 'result') {
        if (!started) throw new Failure(input.context ? 'context_error' : 'sdk_error')
        output.bind(message.session_id)
        if (message.subtype !== 'success' || message.is_error)
          throw new Failure(message.subtype.startsWith('error_max_') ? 'limit' : 'sdk_error')
        output.answer(message.result)
        output.usage({ input: message.usage.input_tokens, output: message.usage.output_tokens })
        completed = true
      }
    }
    if (!completed) throw new Failure(!started && input.context ? 'context_error' : 'sdk_error')
  } finally {
    stream.close()
  }
}
