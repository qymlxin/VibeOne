import { setTimeout as delay } from 'node:timers/promises'
import { claude, type ClaudeFactory } from './claude.ts'
import { codex, type CodexFactory } from './codex.ts'
import { Decisions } from './decisions.ts'
import {
  HostError,
  type Host,
  type Claim,
  type Problem,
  type Snapshot,
  type Usage,
  type Step,
} from './host.ts'
import type { Input, Output } from './public.ts'
import { checkWorkspace, enginesFor, session, Failure, type RunnerSettings } from './settings.ts'

type Providers = { codex?: CodexFactory; claude?: ClaudeFactory }

// Redact before sending each cumulative snapshot, including credentials split
// across stream chunks. A partial match is held until the next snapshot.
function visible(value: string, secrets: string[], final: boolean) {
  let text = value
  for (const secret of secrets) {
    text = text.replaceAll(secret, '[redacted]')
    if (!final) {
      const start = Math.max(0, text.length - secret.length + 1)
      for (let i = start; i < text.length; i++) {
        if (text[i] === secret[0] && secret.startsWith(text.slice(i))) {
          text = text.slice(0, i)
          break
        }
      }
    }
  }
  return Buffer.byteLength(text) <= 128 * 1024 ? text : '[redacted]'
}

export async function runTurn(
  settings: RunnerSettings,
  job: Claim,
  host: Host,
  signal: AbortSignal,
  providers: Providers = {},
  interval = 1000,
) {
  const controller = new AbortController()
  const stop = new AbortController()
  const steps: Step[] = []
  const slots = new Map<string, number>()
  let truncated = false
  const secrets = [settings.nodeKey, job.lease, ...Object.values(settings.keys)]
  let answer = '',
    context: string | undefined,
    usage: Usage | undefined,
    error: Problem | undefined
  let lost = false
  let verifyRoot: (() => void) | undefined
  const snapshot = (final = false): Snapshot => ({
    id: job.id,
    lease: job.lease,
    answer: visible(answer, secrets, final),
    steps: [...steps],
    ...(context ? { context } : {}),
  })
  function interrupt(reason: Problem) {
    if (reason === 'cancelled' || !error) error = reason
    controller.abort()
  }
  const decisions =
    settings.interactive && job.engine === 'claude'
      ? new Decisions(controller.signal, secrets, () => interrupt('cancelled'))
      : undefined
  const shutdown = () => interrupt('offline')
  async function heartbeat() {
    try {
      const request = decisions?.current
      const reply = await host.heartbeat({ ...snapshot(), ...(request ? { request } : {}) })
      if (reply.cancel) interrupt('cancelled')
      else if (reply.decision && !decisions?.deliver(request, reply.decision))
        interrupt('sdk_error')
    } catch {
      // The Host may already have reassigned the lease. Never publish stale output.
      lost = true
      interrupt('offline')
    }
    if (!controller.signal.aborted) {
      try {
        verifyRoot?.()
      } catch (cause) {
        interrupt(cause instanceof Failure ? cause.code : 'offline')
      }
    }
  }
  async function monitor() {
    while (!stop.signal.aborted && !controller.signal.aborted) {
      try {
        await delay(interval, undefined, { signal: stop.signal })
      } catch {
        return
      }
      if (!stop.signal.aborted) await heartbeat()
    }
  }

  let running: Promise<void> | undefined
  signal.addEventListener('abort', shutdown, { once: true })
  try {
    if (signal.aborted) shutdown()
    if (!enginesFor(settings).includes(job.engine)) throw new Failure('offline')
    if (settings.personal && settings.edit && job.engine === 'claude' && !decisions)
      throw new Failure('offline')
    if (settings.personal) controller.signal.throwIfAborted()
    await heartbeat()
    controller.signal.throwIfAborted()
    // Inspect after the network round trip. A changed checkout must not pass
    // admission based on a scan made before the Host answered.
    const scan = performance.now()
    try {
      const selected = settings.selectRoot(job.sessionId)
      selected.verify()
      checkWorkspace(selected.path)
    } catch {
      throw new Failure('offline')
    }
    if (performance.now() - scan > 10_000) {
      await heartbeat()
      controller.signal.throwIfAborted()
    }
    const local = session(settings, job)
    verifyRoot = local.verify
    if (decisions || settings.personal) secrets.push(local.workspace, local.home)
    const command = settings.personal && {
      ...settings.personal.command(job.engine),
      verify: local.verify,
    }
    if (command) {
      secrets.push(command.path)
      if (command.nodeBin) secrets.push(command.nodeBin)
    }
    if (settings.personal) secrets.push(settings.state, settings.personal.home)
    const input: Omit<Input, 'key'> = {
      ask: decisions
        ? async (prompt, signal) => {
            local.verify()
            const result = await decisions.ask(prompt, signal)
            local.verify()
            return result
          }
        : undefined,
      cwd: local.workspace,
      home: local.home,
      controller,
      edit: settings.edit,
      context: job.context,
      effort: job.effort,
      images: job.images,
      prompt: 'Agent: ' + job.agentName + '\nRole: ' + job.role + '\n\n' + job.text,
    }
    const output: Output = {
      bind(id) {
        controller.signal.throwIfAborted()
        // A context is sent separately from redacted answer text.
        if (
          !context &&
          settings.personal &&
          (typeof id !== 'string' || secrets.some((secret) => id.includes(secret)))
        )
          throw new Failure('context_error')
        if (!context) secrets.push(id)
        context = local.bind(id)
      },
      step(kind, text, slot) {
        if (Buffer.byteLength(text) > 1024) return
        const index = slot ? slots.get(slot) : undefined
        // Replace instead of mutating a step that may be in an in-flight heartbeat.
        if (index !== undefined) {
          if (!truncated || index < 79) steps[index] = { kind, text }
          return
        }
        if (steps.length >= 80) {
          truncated = true
          steps[79] = { kind: 'notice', text: '步骤较多，仅保留前 79 项' }
          return
        }
        if (slot && slot.length <= 256) slots.set(slot, steps.length)
        steps.push({ kind, text })
      },
      answer(text) {
        if (Buffer.byteLength(text) > 128 * 1024) throw new Failure('limit')
        answer = text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
      },
      usage(value) {
        if (![value.input, value.output].every((n) => Number.isSafeInteger(n) && n >= 0))
          throw new Failure('sdk_error')
        usage = value
      },
    }
    running = monitor()
    if (job.engine === 'codex' && settings.personal?.codex) {
      if (!command) throw new Failure('offline')
      await codex({ ...input, localHome: settings.personal.home, command }, output, providers.codex)
    } else {
      const key = settings.keys[job.engine]
      if (!key) throw new Failure('offline')
      if (job.engine === 'codex') await codex({ ...input, key }, output, providers.codex)
      else if (job.engine === 'claude')
        await claude({ ...input, key, command }, output, providers.claude)
      else throw new Failure('offline')
    }
    local.verify()
    if (!answer.trim() || !context || !usage) throw new Failure('sdk_error')
  } catch (cause) {
    error ??=
      cause instanceof Failure
        ? cause.code
        : job.context && !context
          ? 'context_error'
          : 'sdk_error'
    controller.abort()
  } finally {
    stop.abort()
    if (decisions?.current) interrupt('sdk_error')
    await running
    signal.removeEventListener('abort', shutdown)
  }
  if (settings.personal && signal.aborted) return
  if (settings.personal && lost) throw new Failure('offline')
  if (lost) return
  await host.finish({
    ...snapshot(!error),
    status: error === 'cancelled' ? 'cancelled' : error ? 'failed' : 'succeeded',
    ...(usage ? { usage } : {}),
    ...(error ? { error } : {}),
  })
}

export async function serve(
  settings: RunnerSettings,
  host: Host,
  signal: AbortSignal,
  providers: Providers = {},
) {
  let backoff = 1000
  while (!signal.aborted) {
    let wait = 1500
    try {
      const job = await host.poll(signal)
      if (job) {
        await runTurn(settings, job, host, signal, providers)
        wait = 0
      }
      backoff = 1000
    } catch (error) {
      if (signal.aborted) return
      if (settings.personal) throw error
      if (error instanceof HostError && (error.status === 401 || error.status === 403)) throw error
      if (backoff === 1000) console.error('Chat Host unavailable or busy. Retrying.')
      wait = backoff
      backoff = Math.min(15000, backoff * 2)
    }
    if (wait) await delay(wait, undefined, { signal }).catch(() => {})
  }
}
