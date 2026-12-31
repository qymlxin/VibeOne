import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  Input as CodexInput,
  CodexOptions,
  ThreadEvent,
  ThreadOptions,
} from '@openai/codex-sdk'
import { environment, Failure, runtimePath, type InstalledCommand } from './settings.ts'
import type { Input, Output } from './public.ts'

const load = () => import('@openai/codex-sdk')
export async function publicApiAvailable() {
  return typeof (await load()).Codex === 'function'
}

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

type LocalInput = Omit<Input, 'key'> & { localHome: string; key?: never; command: InstalledCommand }
export async function codex(input: Input | LocalInput, output: Output, create?: CodexFactory) {
  const local = 'localHome' in input
  if (
    local
      ? !input.localHome || input.key !== undefined || typeof input.edit !== 'boolean' || input.ask
      : !input.key
  )
    throw new Failure('offline')
  if (!create) {
    const { Codex } = await load()
    create = (options) => new Codex(options)
  }
  input.controller.signal.throwIfAborted()
  // Local authentication belongs entirely to the official runtime. Scratch
  // images and VibeOne's private binding index still use input.home.
  const env = environment(local ? input.localHome : input.home)
  const shell = { inherit: 'none', set: { PATH: env.PATH! } }
  if (local) input.command.verify()
  const sdk = create(
    local
      ? {
          codexPathOverride: input.command.path,
          env: { HOME: input.localHome, PATH: runtimePath(input.command.nodeBin), LANG: env.LANG! },
          config: {
            model_provider: 'openai',
            mcp_servers: {},
            sandbox_workspace_write: {
              writable_roots: [],
              exclude_slash_tmp: true,
              exclude_tmpdir_env_var: true,
              network_access: false,
            },
            shell_environment_policy: shell,
            features: {
              apps: false,
              hooks: false,
              memories: false,
              multi_agent: false,
              remote_plugin: false,
              shell_snapshot: false,
              shell_tool: false,
              skill_mcp_dependency_install: false,
            },
          },
        }
      : {
          apiKey: input.key,
          env: { ...env, CODEX_HOME: input.home },
          config: { shell_environment_policy: shell },
        },
  )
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

async function consume(
  thread: Stream,
  prompt: CodexInput,
  input: Input | LocalInput,
  output: Output,
) {
  const { signal } = input.controller
  signal.throwIfAborted()
  // Preparing image files can yield between SDK construction and first use.
  if ('localHome' in input) input.command.verify()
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
      } else if (item.type === 'command_execution') {
        const label =
          item.status === 'failed'
            ? '命令执行失败'
            : item.status !== 'completed'
              ? '命令已开始'
              : item.exit_code !== undefined && item.exit_code !== 0
                ? '命令结束 · 非零退出'
                : '命令已完成'
        output.step('tool', label, 'cmd.' + item.id)
      } else if (item.type === 'file_change' && event.type === 'item.completed') {
        const counts = { add: 0, update: 0, delete: 0 }
        for (const change of item.changes) {
          if (change.kind === 'add' || change.kind === 'update' || change.kind === 'delete')
            counts[change.kind]++
        }
        const summary = [item.status === 'completed' ? '文件变更已完成' : '文件变更未完成']
        if (counts.add) summary.push('新增 ' + counts.add)
        if (counts.update) summary.push('修改 ' + counts.update)
        if (counts.delete) summary.push('删除 ' + counts.delete)
        output.step('tool', summary.join(' · '), 'patch.' + item.id)
      } else if (item.type === 'todo_list') {
        output.step(
          'plan',
          '计划 · ' + item.items.filter((i) => i.completed).length + '/' + item.items.length,
          'plan.' + item.id,
        )
      }
    }
  }
  if (!started) throw new Failure(input.context ? 'context_error' : 'sdk_error')
  if (!completed || !final) throw new Failure('sdk_error')
}
