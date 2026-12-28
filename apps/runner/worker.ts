import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { canEditCode, type Engine, type WorkOrder } from '../../packages/contracts/model.ts'
import { order, outcome, type Completion, type Progress } from '../../packages/contracts/runner.ts'
import { execute, configured, MissingKey, InvalidOutput } from './sdk.ts'
import { prepare, snapshot, verifyCheckpoint, CheckoutChanged } from './workspace.ts'

export interface WorkerOptions {
  url: string
  project: string
  token: string
  keys: Partial<Record<Engine, string>>
  repo: string
  root: string
  shareDiff: boolean
  readOnly?: boolean
}
export function validateOptions(options: WorkerOptions) {
  const url = new URL(options.url)
  if (
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/'
  )
    throw Error('Use an HTTPS service origin, or loopback HTTP')
  if (
    !/^[A-Z][A-Z0-9]{1,11}$/.test(options.project) ||
    !options.root ||
    !options.repo ||
    options.token.length < 32 ||
    !configured(options.keys).length
  )
    throw Error('Missing runner settings or SDK credentials')
}
export function safeAnswer(value: unknown, secrets: string[]) {
  const body = JSON.stringify(value)
  // Reserve room in the 512 KiB envelope for progress and the lease.
  if (Buffer.byteLength(body) > 464 * 1024) throw new InvalidOutput()
  if (secrets.some((secret) => secret && body.includes(secret))) throw new InvalidOutput()
  return outcome.parse(value)
}

export async function runJob(
  settings: WorkerOptions,
  job: WorkOrder,
  request: (action: string, body: unknown) => Promise<unknown>,
  signal: AbortSignal,
) {
  if (settings.readOnly && canEditCode(job.role)) {
    await request('finish', {
      id: job.id,
      lease: job.lease,
      steps: [],
      completion: { status: 'failed', error: 'cancelled' },
    })
    return
  }
  const events: Progress[] = []
  const controller = new AbortController()
  let aborted: 'timeout' | 'cancelled' | 'interrupted' | undefined
  const abort = (reason: typeof aborted) => {
    aborted ??= reason
    controller.abort()
  }
  const cancel = () => abort('interrupted')
  signal.addEventListener('abort', cancel, { once: true })
  if (signal.aborted) cancel()
  const timeout = setTimeout(() => abort('timeout'), 50 * 60_000)
  const take = () => ({ id: job.id, lease: job.lease, steps: events.splice(0, 30) })
  let heartbeat: Promise<void> | undefined
  const timer = setInterval(() => {
    if (heartbeat) return
    heartbeat = request('heartbeat', take())
      .then((reply) => {
        if ((reply as { cancel?: boolean }).cancel) abort('cancelled')
      })
      .catch(() => abort('interrupted'))
      .finally(() => {
        heartbeat = undefined
      })
  }, 4_000)
  let home: string | undefined
  let completion: Completion
  let failure: 'sdk_error' | 'workspace_error' = 'workspace_error'
  try {
    const checkout = await prepare(settings.repo, settings.root, job.requirement, !!job.expected)
    const readOnly = !canEditCode(job.role)
    const before =
      readOnly || job.expected ? (await snapshot(checkout, false)).checkpoint : undefined
    if (job.expected) verifyCheckpoint(before!, job.expected)
    home = await mkdtemp(join(tmpdir(), 'vibeone-sdk-'))
    failure = 'sdk_error'
    const answer = await execute(
      job,
      { cwd: checkout.cwd, home, key: settings.keys[job.engine] ?? '', controller },
      (item) => {
        if (events.length < 30) events.push(item)
      },
    )
    failure = 'workspace_error'
    const review = await snapshot(checkout, settings.shareDiff)
    if (readOnly) verifyCheckpoint(review.checkpoint, before!)
    const result = safeAnswer({ ...answer, ...review }, [
      settings.token,
      job.lease,
      ...Object.values(settings.keys),
    ])
    completion = { status: 'succeeded', result }
  } catch (error) {
    completion = {
      status: 'failed',
      error:
        error instanceof CheckoutChanged
          ? 'checkout_changed'
          : error instanceof MissingKey
            ? 'credentials'
            : error instanceof InvalidOutput
              ? 'invalid_output'
              : failure,
    }
  } finally {
    clearTimeout(timeout)
    clearInterval(timer)
    signal.removeEventListener('abort', cancel)
    await heartbeat
    if (home) await rm(home, { recursive: true, force: true })
  }
  if (aborted) completion = { status: 'failed', error: aborted }
  await request('finish', { ...take(), completion })
}

export async function serveWorker(options: WorkerOptions, signal: AbortSignal) {
  validateOptions(options)
  const instance = randomUUID(),
    engines = configured(options.keys)
  const base = new URL('/api/runners/' + options.project + '/', options.url)
  async function request(action: string, body: unknown): Promise<unknown> {
    const response = await fetch(new URL(action, base), {
      method: 'POST',
      headers: { authorization: 'Bearer ' + options.token, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(12_000),
      redirect: 'error',
    })
    if (!response.ok) throw Error('Runner HTTP ' + response.status)
    return response.json()
  }
  let failed = false
  while (!signal.aborted) {
    let wait = 1500
    try {
      const raw = await request('poll', { instance, engines, readOnly: options.readOnly })
      if (failed) console.info('Reconnected')
      failed = false
      if (raw !== null) {
        const job = order.parse(raw)
        if (
          job.project !== options.project ||
          !job.requirement.startsWith(job.project + '-') ||
          !engines.includes(job.engine)
        )
          throw Error('Unexpected runner assignment')
        console.info('Running', job.requirement, job.role, job.engine)
        await runJob(options, job, request, signal)
        wait = 0
      }
    } catch {
      if (!failed)
        console.error('Runner request failed. Check origin, project, credentials and lease status.')
      failed = true
      wait = 6_000
    }
    if (wait && !signal.aborted) await delay(wait, undefined, { signal }).catch(() => {})
  }
}
