import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  Codex,
  type Input as CodexInput,
  type CodexOptions,
  type ThreadEvent,
  type ThreadOptions,
} from '@openai/codex-sdk'
import { environment, Failure } from './settings.ts'
import type { Input, Output } from './public.ts'

type Stream = {
  runStreamed(
    prompt: CodexInput,
    options: { signal: AbortSignal },
  ): Promise<{ events: AsyncIterable<ThreadEvent> }>
}
export type CodexFactory = (options: CodexOptions) => {
  startThread(options: ThreadOptions): Stream
  resumeThread(id: string, options: ThreadOptions): Stream
}

export async function codex(
  input: Input,
  output: Output,
  create: CodexFactory = (options) => new Codex(options),
) {
  const env = environment(input.home)
  const sdk = create({
    apiKey: input.key,
    env: { ...env, CODEX_HOME: input.home },
    config: { shell_environment_policy: { inherit: 'none', set: { PATH: env.PATH! } } },
  })
  const options: ThreadOptions = {
    workingDirectory: input.cwd,
    ...(input.effort ? { modelReasoningEffort: input.effort } : {}),
    sandboxMode: input.edit ? 'workspace-write' : 'read-only',
    networkAccessEnabled: false,
    webSearchMode: 'disabled',
    approvalPolicy: 'never',
  }
  const thread = input.context ? sdk.resumeThread(input.context, options) : sdk.startThread(options)
  const { signal } = input.controller
  signal.throwIfAborted()
  if (!input.images) return consume(thread, input.prompt, input, output)
  // The SDK accepts local paths. Never use a user-supplied name or write to the checkout.
  const dir = await mkdtemp(join(input.home, 'vo-input-'))
  try {
    const prompt: CodexInput = [{ type: 'text', text: input.prompt }]
    for (const [i, data] of input.images.entries()) {
      signal.throwIfAborted()
      const path = join(dir, String(i) + '.jpg')
      await writeFile(path, Buffer.from(data, 'base64'), { flag: 'wx', mode: 0o600 })
      prompt.push({ type: 'local_image', path })
    }
    await consume(thread, prompt, input, output)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

async function consume(thread: Stream, prompt: CodexInput, input: Input, output: Output) {
  const { signal } = input.controller
  signal.throwIfAborted()
  const { events } = await thread.runStreamed(prompt, { signal })
  let started = false,
    completed = false,
    final = false
  for await (const event of events) {
    signal.throwIfAborted()
    if (event.type === 'thread.started') {
      output.bind(event.thread_id)
      started = true
      output.step('notice', 'Codex')
    } else if (event.type === 'error' || event.type === 'turn.failed') {
      throw new Failure(!started && input.context ? 'context_error' : 'sdk_error')
    } else if (event.type === 'turn.completed') {
      output.usage({ input: event.usage.input_tokens, output: event.usage.output_tokens })
      completed = true
    } else if (
      event.type === 'item.started' ||
      event.type === 'item.updated' ||
      event.type === 'item.completed'
    ) {
      if (!started) throw new Failure('context_error')
      const item = event.item
      if (item.type === 'agent_message' && item.phase !== 'commentary') {
        output.answer(item.text)
        if (event.type === 'item.completed' && item.phase !== 'partial_answer') final = true
      } else if (item.type === 'command_execution' && event.type === 'item.started') {
        output.step('tool', '执行命令')
      } else if (item.type === 'file_change' && event.type === 'item.completed') {
        output.step('tool', '文件变更 · ' + item.changes.length)
      } else if (item.type === 'todo_list') {
        output.step(
          'plan',
          '计划 · ' + item.items.filter((i) => i.completed).length + '/' + item.items.length,
        )
      }
    }
  }
  if (!started) throw new Failure(input.context ? 'context_error' : 'sdk_error')
  if (!completed || !final) throw new Failure('sdk_error')
}
