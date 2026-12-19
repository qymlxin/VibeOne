import { join } from 'node:path'
import {
  allowedPaths,
  checkTraffic,
  toRouteFile,
} from '../../../packages/contracts/gateway-rules.ts'
import { renderSite } from './sites.ts'
import { gatewayProbes } from './gateway-probes.ts'
import { ensureEdge, edgeReady, reloadEdge, validateEdge } from './edge.ts'
import { verifyBundle } from './bundles.ts'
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
  const { file } = profile
  const verify = gatewayProbes(profile)
  async function read() {
    if (profile.kind === 'nginx') await checkedText(profile.config, profile.checksum)
    const before = await fileIdentity(file),
      body = await checkedText(file)
    const digest = /^# VibeOne (sha256:[a-f0-9]{64})\n/.exec(body)?.[1]
    if (!digest) throw Error('Unmanaged route file')
    const current = await stagedTraffic(profile, digest)
    if (body !== renderSite(profile, current)) throw Error('Route drift')
    const [healthy, active] = await Promise.all([
      verify({ current }),
      profile.kind === 'caddy' || profile.kind === 'haproxy'
        ? edgeReady(profile, run).catch(() => false)
        : true,
    ])
    const identity = await fileIdentity(file)
    if (before !== identity) throw Error('Route changed during inspection')
    return {
      current,
      identity,
      healthy: active && healthy === 'passed',
    }
  }
  async function inspect(digest: string) {
    const version = await stagedTraffic(profile, digest)
    if (profile.kind === 'caddy' || profile.kind === 'haproxy') await ensureEdge(profile, run)
    if ((await verify({ candidate: version })) !== 'passed') throw Error('Unavailable upstream')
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
