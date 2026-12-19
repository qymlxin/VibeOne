import { join } from 'node:path'
import {
  allowedPaths,
  checkTraffic,
  toRouteFile,
} from '../../../packages/contracts/gateway-rules.ts'
import { renderSite, sitePaths } from './sites.ts'
import type { RuntimeVersion } from '../../../packages/contracts/runtime.ts'
import { ensureEdge, edgeReady, reloadEdge, validateEdge } from './edge.ts'
import { verifyBundle } from './bundles.ts'
import {
  assertSnapshot,
  checkedText,
  fileIdentity,
  invoke,
  probe,
  replaceFile,
  Unchanged,
  type Driver,
  type Invoke,
} from './platform.ts'
import type { GateProfile } from './profile.ts'
export async function stagedTraffic(profile: GateProfile, digest: string) {
  const root = await verifyBundle(join(profile.home, 'releases'), digest)
  const path = join(root, 'routes', profile.name + '.json')
  const rows = checkTraffic(allowedPaths(profile), JSON.parse(await checkedText(path)))
  const version = { digest, ...toRouteFile(rows) }
  return version
}
export async function renderRoute(profile: GateProfile, digest: string) {
  return renderSite(profile, await stagedTraffic(profile, digest))
}
export function gatewayDriver(profile: GateProfile, run: Invoke = invoke): Driver {
  const { file, port, host } = profile
  async function ready(version: RuntimeVersion, live: boolean) {
    const checks = sitePaths(profile, version).flatMap(({ prefix, marker, peers }) => {
      const path = prefix + profile.probe.slice(1)
      const upstreams = peers.map(
        (p) => async () => (await probe(p.port, path, host, p.host)).healthy,
      )
      if (!live) return upstreams
      return [
        async () => {
          const status = await probe(port, path, host)
          return (
            status.healthy &&
            status.release === version.digest &&
            (!marker || status.route === marker)
          )
        },
        ...upstreams,
      ]
    })
    // A target can have up to 8 paths and 8 active upstreams per path.
    // Avoid starting every outbound check at once when an upstream is down.
    for (let i = 0; i < checks.length; i += 16) {
      if (!(await Promise.all(checks.slice(i, i + 16).map((test) => test()))).every(Boolean))
        return false
    }
    return true
  }
  async function read() {
    if (profile.kind === 'nginx') await checkedText(profile.config, profile.checksum)
    const before = await fileIdentity(file),
      body = await checkedText(file)
    const digest = /^# VibeOne (sha256:[a-f0-9]{64})\n/.exec(body)?.[1]
    if (!digest) throw Error('Unmanaged route file')
    const current = await stagedTraffic(profile, digest)
    if (body !== renderSite(profile, current)) throw Error('Route drift')
    const [healthy, active] = await Promise.all([
      ready(current, true),
      profile.kind === 'caddy' || profile.kind === 'haproxy'
        ? edgeReady(profile, run).catch(() => false)
        : true,
    ])
    const identity = await fileIdentity(file)
    if (before !== identity) throw Error('Route changed during inspection')
    return {
      current,
      identity,
      healthy: active && healthy,
    }
  }
  async function inspect(digest: string) {
    const version = await stagedTraffic(profile, digest)
    if (profile.kind === 'caddy' || profile.kind === 'haproxy') await ensureEdge(profile, run)
    if (!(await ready(version, false))) throw Error('Unavailable upstream')
    return version
  }
  return {
    read,
    candidate: inspect,
    async apply(previous, next, signal) {
      const desired = renderSite(profile, await inspect(next.digest))
      const baseline = renderSite(profile, previous.current)
      assertSnapshot(previous, await read(), signal)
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
