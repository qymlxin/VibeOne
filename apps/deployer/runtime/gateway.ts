import { join } from 'node:path'
import {
  allowedPaths,
  checkTraffic,
  toRouteFile,
} from '../../../packages/contracts/gateway-rules.ts'
import { selectedPrefixes } from '../../../packages/contracts/gateway-diff.ts'
import { renderSite } from './sites.ts'
import { gatewayProbes } from './gateway-probes.ts'
import { ensureEdge, edgeReady, reloadEdge, validateEdge } from './edge.ts'
import { gatewayLimits } from '../../../packages/contracts/runtime.ts'
import { verifyBundle, verifiedAsset } from './bundles.ts'
import {
  assertSnapshot,
  checkedText,
  fileIdentity,
  invoke,
  replaceFile,
  Unchanged,
  type Driver,
  type Invoke,
} from './platform.ts'
import type { GateProfile } from './profile.ts'
async function staged(profile: GateProfile, digest: string, signal?: AbortSignal) {
  const releases = join(profile.home, 'releases')
  const { path, checksum } = await verifiedAsset(
    releases,
    digest,
    'routes/' + profile.name + '.json',
    signal,
  )
  const identity = await fileIdentity(path)
  const paths = allowedPaths(profile)
  const stripPrefixes = selectedPrefixes(paths)
  const rows = checkTraffic(paths, JSON.parse(await checkedText(path, checksum, signal)))
  return {
    version: { digest, ...toRouteFile(rows), ...(stripPrefixes ? { stripPrefixes } : {}) },
    async recheck() {
      await verifyBundle(releases, digest, signal)
      if (identity !== (await fileIdentity(path)))
        throw Error('Staged route changed during inspection')
    },
  }
}
export async function stagedTraffic(profile: GateProfile, digest: string) {
  return (await staged(profile, digest)).version
}
export async function renderRoute(profile: GateProfile, digest: string) {
  return renderSite(profile, await stagedTraffic(profile, digest))
}

function timedOut() {
  return new DOMException('Gateway inspection timed out', 'TimeoutError')
}
async function bounded<T>(
  ms: number,
  parent: AbortSignal | undefined,
  work: (signal: AbortSignal) => Promise<T>,
) {
  const until = performance.now() + ms
  const deadline = AbortSignal.timeout(ms)
  const signal = parent ? AbortSignal.any([parent, deadline]) : deadline
  signal.throwIfAborted()
  try {
    const result = await work(signal)
    signal.throwIfAborted()
    if (performance.now() >= until) throw timedOut()
    return result
  } catch (error) {
    signal.throwIfAborted()
    throw error
  }
}

export function gatewayDriver(profile: GateProfile, run: Invoke = invoke): Driver {
  const { file } = profile
  const verify = gatewayProbes(profile)
  const scoped =
    (signal: AbortSignal): Invoke =>
    (program, args, options) =>
      run(program, args, { ...options, signal })
  async function base(signal: AbortSignal) {
    if (profile.kind === 'nginx') await checkedText(profile.config, profile.checksum, signal)
  }
  async function inspect(signal: AbortSignal, proposed?: string, expected?: string) {
    await base(signal)
    const before = await fileIdentity(file)
    const body = await checkedText(file, undefined, signal)
    const digest = /^# VibeOne (sha256:[a-f0-9]{64})\n/.exec(body)?.[1]
    if (!digest) throw Error('Unmanaged route file')
    if (proposed === digest || (expected && digest !== expected))
      throw Error('Unexpected gateway baseline')
    const current = await staged(profile, digest, signal)
    if (body !== renderSite(profile, current.version)) throw Error('Route drift')
    const candidate = proposed ? await staged(profile, proposed, signal) : undefined
    let active = true
    if (profile.kind === 'caddy' || profile.kind === 'haproxy') {
      if (candidate) await ensureEdge(profile, scoped(signal))
      active = await edgeReady(profile, scoped(signal)).catch(() => false)
    }
    const status = active
      ? await verify({ current: current.version, candidate: candidate?.version }, signal)
      : 'failed'
    if (candidate && status === 'timeout') throw timedOut()
    if (candidate && status !== 'passed') throw Error('Unavailable upstream')
    // Approval covers the complete interval, including changes while peers were responding.
    await current.recheck()
    await candidate?.recheck()
    await base(signal)
    const identity = await fileIdentity(file)
    if (before !== identity) throw Error('Route changed during inspection')
    return {
      previous: { current: current.version, identity, healthy: status === 'passed' },
      candidate: candidate?.version,
    }
  }
  async function read(parent?: AbortSignal) {
    return bounded(gatewayLimits.liveMs, parent, async (signal) => (await inspect(signal)).previous)
  }
  async function preview(digest: string, parent?: AbortSignal, expected?: string) {
    return bounded(gatewayLimits.previewMs, parent, async (signal) => {
      const { previous, candidate } = await inspect(signal, digest, expected)
      if (!candidate) throw Error('Missing gateway candidate')
      return { previous, candidate }
    })
  }
  async function candidate(digest: string, parent?: AbortSignal) {
    return bounded(gatewayLimits.liveMs, parent, async (signal) => {
      const next = await staged(profile, digest, signal)
      if (profile.kind === 'caddy' || profile.kind === 'haproxy')
        await ensureEdge(profile, scoped(signal))
      const status = await verify({ candidate: next.version }, signal)
      if (status === 'timeout') throw timedOut()
      if (status !== 'passed') throw Error('Unavailable upstream')
      await next.recheck()
      return next.version
    })
  }
  return {
    read,
    preview,
    candidate,
    async apply(previous, next, signal) {
      const baseline = renderSite(profile, previous.current)
      let desired: string
      try {
        if (previous.healthy) {
          const change = await preview(next.digest, signal, previous.current.digest)
          assertSnapshot(previous, change.previous, signal)
          desired = renderSite(profile, change.candidate)
        } else {
          // An independently authorized rollback can replace an unhealthy live path.
          desired = renderSite(profile, await candidate(next.digest, signal))
          assertSnapshot(previous, await read(signal), signal)
        }
      } catch (error) {
        throw new Unchanged(error instanceof Error ? error.message : 'Gateway verification failed')
      }
      await replaceFile(file, baseline, desired)
      if (profile.kind === 'nginx' || profile.kind === 'haproxy' || profile.kind === 'caddy') {
        try {
          if (profile.kind === 'nginx') {
            await checkedText(profile.config, profile.checksum)
            await run('nginx', ['-t', '-c', profile.config], { signal })
          } else await validateEdge(profile, run, signal)
        } catch {
          await replaceFile(file, desired, baseline)
          throw new Unchanged()
        }
        if ((await checkedText(file)) !== desired) throw Error('Changed before reload')
        if (profile.kind === 'nginx') {
          await checkedText(profile.config, profile.checksum)
          await run('nginx', ['-s', 'reload', '-c', profile.config], { signal })
        } else await reloadEdge(profile, run, signal)
      }
    },
  }
}
