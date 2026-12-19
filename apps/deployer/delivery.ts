import { setTimeout as delay } from 'node:timers/promises'
import { limitedText } from '../../packages/contracts/http.ts'
import { deploymentReceipt, readDeployment } from '../../packages/plugin-sdk/src/delivery.ts'
import type { IncomingHttpHeaders } from 'node:http'
import { cluster, Declined, matchesChange, outcome, prepare, unchanged } from './cluster.ts'
import type { Destination, Secrets } from './settings.ts'
import { Conflict, type Entry, type Journal } from './journal.ts'

// Freshly reserved work can enter apply() once. All recovery paths do reads and callbacks only.
export function delivery(
  spec: Destination,
  secrets: Secrets,
  journal: Journal,
  send: typeof fetch = fetch,
) {
  const api = cluster(spec, secrets, send)
  const callback = spec.workspace + '/api/hooks/' + spec.project + '/receipts/' + spec.environment
  const route =
    spec.image.namespace + '/' + spec.image.deployment + ' [' + spec.image.container + ']'

  async function post(entry: Entry) {
    if (entry.state !== 'receipt' || !entry.report) throw new Conflict('No recorded receipt')
    try {
      const response = await send(callback, {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + secrets().receiptKey,
          'content-type': 'application/json',
        },
        body: JSON.stringify(entry.report),
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      })
      const result = JSON.parse(await limitedText(response, 16384))
      if (
        result?.id !== entry.job.requirement ||
        (!Number.isSafeInteger(result.version) && result.duplicate !== true)
      )
        return entry
    } catch {
      return entry
    }
    return journal.move(entry, { state: 'settled' })
  }
  function finish(entry: Entry, success: boolean, detail: string) {
    const report = deploymentReceipt(entry.job, success, route + ' · ' + detail)
    return post(journal.move(entry, { state: 'receipt', report }))
  }
  function hold(entry: Entry) {
    return entry.state === 'uncertain' ? entry : journal.move(entry, { state: 'uncertain' })
  }
  async function observe(entry: Entry, signal: AbortSignal, confirmUnchanged = false) {
    const until = Date.now() + spec.rolloutSeconds * 1000
    while (!signal.aborted && Date.now() < until) {
      const current = await api.read().catch(() => undefined)
      if (!current) return hold(entry)
      const state = outcome(spec, entry, current)
      if (state === 'ready')
        return finish(
          entry,
          true,
          'Generation ' +
            current.metadata.generation +
            ' · Ready ' +
            current.status.readyReplicas +
            '/' +
            current.spec.replicas +
            ' · ' +
            entry.change!.next.split('@')[1],
        )
      if (state === 'deadline')
        return finish(
          entry,
          false,
          'Generation ' + current.metadata.generation + ' · ProgressDeadlineExceeded',
        )
      if (state === 'drift') {
        if (confirmUnchanged && unchanged(spec, entry, current))
          return finish(
            entry,
            false,
            'Operator verified unchanged image and generation. The original resourceVersion is obsolete.',
          )
        return hold(entry)
      }
      await delay(1500, undefined, { signal }).catch(() => {})
    }
    return hold(entry)
  }
  async function apply(entry: Entry, signal: AbortSignal) {
    const { job } = entry
    let intent: ReturnType<typeof prepare>
    try {
      intent = prepare(
        spec,
        job,
        await api.read(),
        job.action === 'rollback' ? journal.deployed(job.release) : undefined,
      )
    } catch (error) {
      return finish(
        entry,
        false,
        error instanceof Declined ? error.message : 'Preflight unavailable. No change submitted.',
      )
    }
    if (signal.aborted) return finish(entry, false, 'Stopped before mutation')
    const applying = journal.move(entry, { state: 'applying', change: intent.change })
    try {
      const patched = await api.patch(intent.patch)
      if (!matchesChange(spec, applying, patched)) return hold(applying)
    } catch (error) {
      if (error instanceof Declined) return finish(applying, false, error.message)
      return hold(applying)
    }
    return observe(applying, signal)
  }
  return {
    accept(raw: Buffer, headers: IncomingHttpHeaders) {
      const { project, environment, image } = spec
      const job = readDeployment(raw, headers, {
        project,
        environment,
        image,
        signingKey: secrets().signingKey,
      })
      const { entry, fresh } = journal.reserve(job)
      return {
        attempt: job.attempt,
        start: fresh ? (signal: AbortSignal) => apply(entry, signal) : undefined,
      }
    },
    async recover(attempt: string, signal: AbortSignal, confirmUnchanged = false) {
      const entry = journal.get(attempt)
      if (!entry) throw new Conflict('Unknown attempt')
      switch (entry.state) {
        case 'settled':
          return entry
        case 'accepted':
          return finish(entry, false, 'Processing interrupted before any cluster change')
        case 'receipt':
          return post(entry)
        case 'applying':
        case 'uncertain':
          return observe(entry, signal, confirmUnchanged)
      }
    },
  }
}
