import { decision, type Decision, type Prompt } from './decisions.ts'
import { z } from 'zod'
import { enginesFor, type RunnerSettings } from './settings.ts'

const identifier = z.string().regex(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i)
const text = (max: number) =>
  z.string().refine((v) => !!v.trim() && !v.includes('\0') && Buffer.byteLength(v) <= max)
const engine = z.enum(['codex', 'claude'])
const jpeg = z
  .string()
  .min(8)
  .max(699052)
  .refine((value) => {
    const data = Buffer.from(value, 'base64')
    return (
      data.length <= 512 * 1024 &&
      data.toString('base64') === value &&
      data[0] === 255 &&
      data[1] === 216 &&
      data.at(-2) === 255 &&
      data.at(-1) === 217
    )
  })
const claim = z.strictObject({
  id: identifier,
  lease: z.string().regex(/^[a-f0-9]{64}$/i),
  sessionId: identifier,
  agentId: z.union([identifier, z.literal('steward')]),
  agentName: text(64),
  role: text(2048),
  engine,
  text: text(32000),
  context: text(1024).optional(),
  images: z.array(jpeg).min(1).max(2).optional(),
  effort: z.enum(['low', 'medium', 'high']).optional(),
})
const state = z.strictObject({ cancel: z.boolean(), decision: decision.optional() })
const receipt = z.strictObject({ status: z.enum(['succeeded', 'failed', 'cancelled']) })
export type Claim = z.infer<typeof claim>
export type Engine = z.infer<typeof engine>
export type Problem = 'context_error' | 'sdk_error' | 'limit' | 'offline' | 'cancelled'
export type Step = { kind: 'notice' | 'tool' | 'plan'; text: string }
export type Usage = { input: number; output: number }
export type Snapshot = {
  id: string
  lease: string
  answer: string
  steps: Step[]
  context?: string
}
export type Finish = Snapshot & {
  status: 'succeeded' | 'failed' | 'cancelled'
  usage?: Usage
  error?: Problem
}
export interface Host {
  poll(signal: AbortSignal): Promise<Claim | null>
  heartbeat(
    body: Snapshot & { request?: Prompt },
  ): Promise<{ cancel: boolean; decision?: Decision }>
  finish(body: Finish): Promise<void>
}

export class HostError extends Error {
  readonly status: number
  constructor(status: number) {
    super('Host request failed')
    this.status = status
  }
}

// VibeOne Host requests only. No redirects, ambient credentials, third-party
// model traffic or raw errors from the network enter logs.
export function connect(config: RunnerSettings, lifetime?: AbortSignal): Host {
  const { origin, project, instance, nodeKey } = config
  const engines = enginesFor(config)
  if (!engines.length) throw new HostError(403)
  const base = origin + '/v1/nodes/' + project + '/'
  async function post(route: string, body: unknown, signal?: AbortSignal): Promise<unknown> {
    const timeout = AbortSignal.timeout(8000)
    const res = await fetch(base + route, {
      method: 'POST',
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.any([
        timeout,
        ...(signal ? [signal] : []),
        ...(lifetime ? [lifetime] : []),
      ]),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + nodeKey },
      body: JSON.stringify(body),
    })
    if (res.status !== 200 || !res.body) {
      await res.body?.cancel()
      throw new HostError(res.status)
    }
    const chunks: Uint8Array[] = []
    let bytes = 0
    const reader = res.body.getReader()
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > (route === 'poll' ? 2 * 1024 * 1024 : 256 * 1024)) {
        await reader.cancel()
        throw new HostError(413)
      }
      chunks.push(value)
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  }
  return {
    async poll(signal) {
      const item = claim
        .nullable()
        .parse(await post('poll', { instance, engines, inputs: ['effort', 'jpeg'] }, signal))
      if (item && !engines.includes(item.engine)) throw new HostError(409)
      return item
    },
    async heartbeat(body) {
      return state.parse(await post('heartbeat', body))
    },
    async finish(body) {
      receipt.parse(await post('finish', body))
    },
  }
}
