import { gatewayLimits, type RuntimeVersion } from '../../../packages/contracts/runtime.ts'
import type { GateProfile } from './profile.ts'
import { probe } from './platform.ts'
import { currentMarker } from './forwarding.ts'
import { sitePaths } from './sites.ts'

type Versions = { current?: RuntimeVersion; candidate?: RuntimeVersion }
type Check = {
  address: string
  port: number
  path: string
  forwardedPrefix?: string
  expected?: { release: string; marker?: string }
}
type Result = 'passed' | 'failed' | 'timeout'

function checks(profile: GateProfile, { current, candidate }: Versions) {
  const live: Check[] = []
  const direct = new Map<string, Check>()
  function include(version: RuntimeVersion, active: boolean) {
    for (const { prefix, marker, peers, forwardedPrefix } of sitePaths(profile, version)) {
      const path = prefix + profile.probe.slice(1)
      // Live markers are independent evidence, even if a peer shares the listener address.
      if (active)
        live.push({
          address: '127.0.0.1',
          port: profile.port,
          path,
          expected: { release: version.digest, marker },
        })
      const upstream = forwardedPrefix ? profile.probe : path
      for (const { pool, host, port } of peers) {
        const key = JSON.stringify([
          'GET',
          profile.host,
          upstream,
          forwardedPrefix,
          pool,
          host,
          port,
          '2xx',
        ])
        direct.set(key, {
          address: host,
          port,
          path: upstream,
          ...(forwardedPrefix ? { forwardedPrefix } : {}),
        })
      }
    }
  }
  if (current) include(current, true)
  if (candidate) include(candidate, false)
  if (!direct.size) throw Error('Expected an authorized upstream')
  return [...live, ...direct.values()]
}

// One receiver can inspect while observing a signed change. Share capacity, never results.
function capacity() {
  let active = 0
  const waiting = new Set<() => void>()
  return async (signal: AbortSignal, operation: () => Promise<void>) => {
    signal.throwIfAborted()
    if (active < gatewayLimits.concurrency) active++
    else {
      await new Promise<void>((resolve, reject) => {
        const resume = () => {
          signal.removeEventListener('abort', cancel)
          resolve()
        }
        const cancel = () => {
          waiting.delete(resume)
          reject(signal.reason)
        }
        waiting.add(resume)
        signal.addEventListener('abort', cancel, { once: true })
      })
    }
    try {
      signal.throwIfAborted()
      await operation()
    } finally {
      const next = waiting.values().next().value
      if (next) {
        waiting.delete(next)
        next()
      } else active--
    }
  }
}

export function gatewayProbes(profile: GateProfile, read: typeof probe = probe) {
  const run = capacity()
  return async (versions: Versions, parent?: AbortSignal): Promise<Result> => {
    parent?.throwIfAborted()
    const queue = checks(profile, versions)
    const stop = new AbortController()
    async function worker() {
      const signal = AbortSignal.any(parent ? [parent, stop.signal] : [stop.signal])
      while (!signal.aborted) {
        const check = queue.shift()
        if (!check) return
        try {
          await run(signal, async () => {
            const { port, path, address, expected } = check
            const response = await read(
              port,
              path,
              profile.host,
              address,
              signal,
              check.forwardedPrefix,
            )
            if (
              !response.healthy ||
              (expected &&
                (response.release !== expected.release ||
                  !currentMarker(expected.marker, response.route)))
            )
              stop.abort(response.timedOut ? 'timeout' : 'failed')
          })
        } catch {
          if (!signal.aborted) stop.abort('failed')
        }
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(gatewayLimits.concurrency, queue.length) }, worker),
    )
    parent?.throwIfAborted()
    if (!stop.signal.aborted) return 'passed'
    return stop.signal.reason === 'timeout' ? 'timeout' : 'failed'
  }
}
