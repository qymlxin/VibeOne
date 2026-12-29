import { Codex, type CodexOptions, type ThreadEvent, type ThreadOptions } from '@openai/codex-sdk'
import {
  query,
  type SDKMessage,
  type Options,
  type HookCallback,
} from '@anthropic-ai/claude-agent-sdk'
import { lstatSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  canEditCode,
  type Engine,
  type Role,
  type Result,
  type WorkOrder,
} from '../../packages/contracts/model.ts'
import { expectedOutput, outputSchema, type Progress } from '../../packages/contracts/runner.ts'

type Push = (step: Progress) => void
export interface Execution {
  cwd: string
  home: string
  key: string
  role: Role
  controller: AbortController
}
export class InvalidOutput extends Error {}
export class MissingKey extends Error {}
export function configured(keys: Partial<Record<Engine, string>>): Engine[] {
  const engines: Engine[] = []
  if (keys.codex?.trim()) engines.push('codex')
  if (keys.claude?.trim()) engines.push('claude')
  return engines
}
function environment(home: string) {
  const env: Record<string, string> = {
    HOME: home,
    USERPROFILE: home,
    LANG: 'en_US.UTF-8',
    PATH: process.env.PATH ?? '',
  }
  if (process.platform === 'win32' && process.env.SystemRoot)
    env.SystemRoot = process.env.SystemRoot
  return env
}
export function codexOptions(input: Execution): { client: CodexOptions; thread: ThreadOptions } {
  return {
    client: { apiKey: input.key, env: { ...environment(input.home), CODEX_HOME: input.home } },
    thread: {
      workingDirectory: input.cwd,
      sandboxMode: canEditCode(input.role) ? 'workspace-write' : 'read-only',
      networkAccessEnabled: false,
      webSearchMode: 'disabled',
      approvalPolicy: 'never',
    },
  }
}

// Secondary path checks for the named built-in tools. An isolated runner is still required.
export function insideCheckout(cwd: string, path: string): boolean {
  const rel = relative(cwd, resolve(cwd, path))
  if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) return false
  let current = cwd
  for (const component of rel.split(sep)) {
    if (
      [
        '.git',
        '.claude',
        '.codex',
        '.ssh',
        '.npmrc',
        '.netrc',
        '.aws',
        '.kube',
        '.pypirc',
        'id_rsa',
        'id_ed25519',
      ].includes(component.toLowerCase()) ||
      /^\.env|\.(pem|key|p12|pfx|jks)$/i.test(component)
    )
      return false
    current = join(current, component)
    try {
      if (lstatSync(current).isSymbolicLink()) return false
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return false
    }
  }
  return true
}
export function claudeOptions(input: Execution): Options {
  const tools = ['Read', 'Glob', 'Grep']
  if (canEditCode(input.role)) tools.push('Edit', 'Write')
  const boundary: HookCallback = async (event) => {
    if (event.hook_event_name !== 'PreToolUse') return {}
    const args = event.tool_input as { file_path?: unknown; path?: unknown; pattern?: unknown }
    const path = args?.file_path ?? args?.path ?? '.'
    const pattern = args?.pattern
    if (
      typeof path === 'string' &&
      insideCheckout(input.cwd, path) &&
      (event.tool_name !== 'Glob' ||
        (typeof pattern === 'string' && !isAbsolute(pattern) && !pattern.includes('..')))
    )
      return {}
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: 'Outside the approved working directory',
      },
    }
  }
  return {
    cwd: input.cwd,
    env: { ...environment(input.home), ANTHROPIC_API_KEY: input.key },
    abortController: input.controller,
    tools,
    allowedTools: tools,
    permissionMode: 'dontAsk',
    settingSources: [],
    skills: [],
    strictMcpConfig: true,
    mcpServers: {},
    persistSession: false,
    hooks: { PreToolUse: [{ matcher: '^(Read|Glob|Grep|Edit|Write)$', hooks: [boundary] }] },
    maxTurns: 32,
    outputFormat: { type: 'json_schema', schema: outputSchema(input.role) },
  }
}
function decode(role: Role, answer: unknown, usage: Result['usage']): Result {
  const parsed = expectedOutput(role).safeParse(answer)
  if (!parsed.success) throw new InvalidOutput()
  return { ...parsed.data, usage }
}
export async function readCodex(
  events: AsyncIterable<ThreadEvent>,
  role: Role,
  push: Push,
): Promise<Result> {
  let answer: string | undefined
  let usage: Result['usage']
  for await (const event of events) {
    if (event.type === 'error' || event.type === 'turn.failed') throw Error('codex_failed')
    if (event.type === 'turn.started') push({ tag: 'start', text: 'Codex' })
    if (event.type === 'item.started' && event.item.type === 'command_execution')
      push({ tag: 'command', text: 'Command' })
    if (event.type === 'item.completed') {
      const item = event.item
      if (item.type === 'file_change')
        push({ tag: 'edit', text: 'File changes · ' + item.changes.length })
      if (item.type === 'agent_message' && (!item.phase || item.phase === 'final_answer'))
        answer = item.text
    }
    if (event.type === 'turn.completed')
      usage = { input: event.usage.input_tokens, output: event.usage.output_tokens }
  }
  if (!usage || !answer) throw new InvalidOutput()
  let result: unknown
  try {
    result = JSON.parse(answer)
  } catch {
    throw new InvalidOutput()
  }
  return decode(role, result, usage)
}
export async function readClaude(
  events: AsyncIterable<SDKMessage>,
  role: Role,
  push: Push,
): Promise<Result> {
  let result: Result | undefined
  for await (const event of events) {
    if (event.type === 'system' && event.subtype === 'init')
      push({ tag: 'start', text: 'Claude Code' })
    if (event.type === 'assistant') {
      if (event.error) throw Error('claude_failed')
      for (const block of event.message.content)
        if (block.type === 'tool_use') {
          const writes = ['Edit', 'Write'].includes(block.name)
          const reads = ['Read', 'Grep', 'Glob'].includes(block.name)
          if (reads || writes) push({ tag: writes ? 'edit' : 'read', text: block.name })
        }
    }
    if (event.type === 'result') {
      if (event.subtype !== 'success' || event.is_error) throw Error('claude_failed')
      result = decode(role, event.structured_output, {
        input: event.usage.input_tokens,
        output: event.usage.output_tokens,
      })
    }
  }
  if (!result) throw new InvalidOutput()
  return result
}

// This is the only entry point for development intelligence. Never try another provider.
export async function execute(order: WorkOrder, input: Omit<Execution, 'role'>, push: Push) {
  if (!input.key.trim()) throw new MissingKey()
  input.controller.signal.throwIfAborted()
  const options = { ...input, role: order.role }
  if (order.engine === 'codex') {
    const { client, thread } = codexOptions(options)
    const sdk = new Codex(client)
    const turn = await sdk.startThread(thread).runStreamed(order.prompt, {
      outputSchema: outputSchema(order.role),
      signal: input.controller.signal,
    })
    return readCodex(turn.events, order.role, push)
  }
  if (order.engine === 'claude') {
    const conversation = query({ prompt: order.prompt, options: claudeOptions(options) })
    try {
      return await readClaude(conversation, order.role, push)
    } finally {
      conversation.close()
    }
  }
  throw new Error('unsupported_engine')
}
