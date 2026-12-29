import type { IncomingHttpHeaders } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { readDeployment } from '../../../packages/plugin-sdk/src/delivery.ts'
import { artifactDigest } from '../../../packages/contracts/images.ts'
import { runtimeReading, type RuntimeVersion } from '../../../packages/contracts/runtime.ts'
import { Conflict, type Journal, type Entry } from '../journal.ts'
import { receipts } from '../receipts.ts'
import type { Secrets } from '../settings.ts'
import type { HostDestination } from './profile.ts'
import { Unchanged, type Driver, type Snapshot } from './platform.ts'

export async function inspectHost(
  spec: HostDestination,
  driver: Driver,
  digest?: string,
  signal?: AbortSignal,
) {
  const combined = digest === undefined ? undefined : await driver.preview?.(digest, signal)
  const { current, healthy } = combined?.previous ?? (await driver.read(signal))
  if (digest === undefined) return runtimeReading.parse({ target: spec.runtime, current, healthy })
  if (!healthy || digest === current.digest) throw Error('Expected a healthy, different baseline')
  if (!combined) await driver.candidate(current.digest, signal)
  const candidate = combined?.candidate ?? (await driver.candidate(digest, signal))
  if (candidate.digest !== digest) throw Error('Candidate mismatch')
  return runtimeReading.parse({ target: spec.runtime, current, healthy, candidate })
}
export function hostDelivery(
  spec: HostDestination,
  secrets: Secrets,
  journal: Journal,
  driver: Driver,
  send: typeof fetch = fetch,
) {
  const { project, environment, runtime } = spec
  const { post, finish, hold } = receipts(
    spec,
    secrets,
    journal,
    send,
    runtime.kind + ' / ' + runtime.name,
  )
  const digest = (value: string) => artifactDigest(value, runtime.package)
  async function observe(entry: Entry, signal: AbortSignal, verified = false) {
    const intent = entry.host
    if (!intent) throw new Conflict('Missing host intent')
    const until = Date.now() + spec.rolloutSeconds * 1000
    do {
      if (signal.aborted) return hold(entry)
      const observed = await driver.read(signal).catch(() => undefined)
      if (observed) {
        const { current, healthy, identity } = observed
        if (current.digest === intent.next && identity !== intent.identity) {
          // A name and image digest alone cannot distinguish an unstarted or substituted container.
          if (
            (intent.compose &&
              (intent.compose.phase !== 'submitting' ||
                !observed.started ||
                !observed.compose ||
                observed.compose.override !== intent.compose.override)) ||
            (intent.container &&
              (intent.container.phase !== 'starting' || intent.container.identity !== identity)) ||
            ((runtime.kind === 'docker' || runtime.kind === 'podman') && !observed.started)
          )
            return hold(entry)
          if (healthy)
            return finish(entry, true, 'Verified active release ' + current.digest, identity)
          if (Date.now() >= until)
            return finish(
              entry,
              false,
              'Activated version failed readiness checks ' + current.digest,
              identity,
            )
        } else if (
          verified &&
          healthy &&
          current.digest === intent.previous &&
          (intent.compose?.phase === 'replacing'
            ? runtime.kind === 'compose' &&
              observed.compose !== undefined &&
              observed.compose.baseline === intent.compose.baseline
            : identity === intent.identity)
        ) {
          // A human has confirmed no pending manager operation. Also require the absence of staging drift.
          if (!(await driver.candidate(current.digest, signal).catch(() => undefined)))
            return hold(entry)
          if (intent.compose?.phase === 'replacing') {
            // A human restored the previous bytes. Re-read after verifying the staged image.
            const final = await driver.read(signal).catch(() => undefined)
            if (
              !final?.healthy ||
              final.current.digest !== intent.previous ||
              final.identity !== identity ||
              final.compose?.baseline !== intent.compose.baseline ||
              signal.aborted
            )
              return hold(entry)
            return finish(
              entry,
              false,
              'Operator verified the original Compose service and configuration before submission. No activation requested.',
            )
          }
          const container = intent.container
          if (container?.phase === 'staged' && container.reviews?.length) {
            if (!(await driver.parked?.(intent.next, container.identity).catch(() => false)))
              return hold(entry)
            return finish(
              entry,
              false,
              'Operator verified restored original identity and readiness. Candidate never activated.',
            )
          }
          return finish(
            entry,
            false,
            'Operator verified the original version and identity. No change observed.',
          )
        } else if (current.digest !== intent.previous || identity !== intent.identity)
          return hold(entry)
      }
      if (Date.now() >= until) return hold(entry)
      await delay(Math.min(900, Math.max(1, until - Date.now())), undefined, { signal }).catch(
        () => {},
      )
    } while (true)
  }
  async function apply(entry: Entry, signal: AbortSignal) {
    const { job } = entry
    const next = digest(job.artifact),
      fallback = digest(job.fallback)
    if (!next || !fallback) throw new Conflict('Invalid artifact')
    let previous: Snapshot, candidate: RuntimeVersion
    try {
      const combined =
        job.action === 'deploy' ? await driver.preview?.(next, signal, fallback) : undefined
      previous = combined?.previous ?? (await driver.read(signal))
      if (job.action === 'deploy') {
        if (!previous.healthy || previous.current.digest !== fallback)
          return finish(entry, false, 'Baseline changed or unhealthy. No mutation submitted.')
        if (!combined) await driver.candidate(fallback, signal)
      } else {
        const prior = journal.deployed(job.release)
        if (
          !prior?.host ||
          prior.host.previous !== next ||
          prior.host.next !== previous.current.digest ||
          prior.appliedIdentity !== previous.identity
        ) {
          return finish(
            entry,
            false,
            'Rollback does not match the last applied identity. No mutation submitted.',
          )
        }
      }
      candidate = combined?.candidate ?? (await driver.candidate(next, signal))
      if (candidate.digest !== next) throw Error('Unexpected artifact')
    } catch {
      return finish(entry, false, 'Target or staged release unavailable. No mutation submitted.')
    }
    if (signal.aborted) return finish(entry, false, 'Stopped before change')
    let applying = journal.move(entry, {
      state: 'applying',
      host: { previous: previous.current.digest, identity: previous.identity, next },
    })
    try {
      await driver.apply(previous, candidate, signal, (phase, identity) => {
        applying =
          phase === 'replacing' || phase === 'submitting'
            ? journal.composeCheckpoint(applying, phase, identity)
            : journal.checkpoint(applying, phase, identity)
      })
    } catch (error) {
      if (
        error instanceof Unchanged &&
        (!applying.host?.container || applying.host.container.phase === 'preparing') &&
        (!applying.host?.compose || applying.host.compose.phase === 'preparing')
      )
        return finish(applying, false, 'Precondition failed. No live change submitted.')
      // The manager may have accepted the update before the connection ended.
      return hold(applying)
    }
    return observe(applying, signal)
  }
  return {
    accept(raw: Buffer, headers: IncomingHttpHeaders) {
      const job = readDeployment(raw, headers, {
        project,
        environment,
        runtime,
        signingKey: secrets().signingKey,
      })
      const { entry, fresh } = journal.reserve(job)
      return {
        attempt: job.attempt,
        start: fresh ? (signal: AbortSignal) => apply(entry, signal) : undefined,
      }
    },
    async recover(attempt: string, signal: AbortSignal, verified = false) {
      const entry = journal.get(attempt)
      if (!entry) throw new Conflict('Unknown attempt')
      switch (entry.state) {
        case 'settled':
          return entry
        case 'accepted':
          return finish(entry, false, 'Interrupted before change')
        case 'receipt':
          return post(entry)
        case 'applying':
        case 'uncertain':
          return observe(entry, signal, verified)
      }
    },
  }
}
