import {
  query,
  type HookCallback,
  type Options,
  type SDKMessage,
  type SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk'
import { isAbsolute } from 'node:path'
import { allowedPath, environment, Failure } from './settings.ts'
import type { Input, Output } from './public.ts'

export type ClaudeFactory = (args: {
  prompt: string | AsyncIterable<SDKUserMessage>
  options: Options
}) => AsyncIterable<SDKMessage> & { close(): void }
export function options(input: Input): Options {
  const tools = ['Read', 'Glob', 'Grep']
  if (input.edit) tools.push('Edit', 'Write')
  const boundary: HookCallback = async (event) => {
    if (event.hook_event_name !== 'PreToolUse') return {}
    const args = event.tool_input as { path?: unknown; file_path?: unknown; pattern?: unknown }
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
    env: { ...environment(input.home), ANTHROPIC_API_KEY: input.key },
    tools,
    allowedTools: tools,
    permissionMode: 'dontAsk',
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
async function* withImages(input: Input): AsyncGenerator<SDKUserMessage> {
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

export async function claude(input: Input, output: Output, run: ClaudeFactory = query) {
  const stream = run({
    prompt: input.images ? withImages(input) : input.prompt,
    options: options(input),
  })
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
          if (block.type === 'tool_use') {
            if (['Read', 'Glob', 'Grep'].includes(block.name)) output.step('tool', '读取工作区')
            if (['Write', 'Edit'].includes(block.name)) output.step('tool', '编辑文件')
          }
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
