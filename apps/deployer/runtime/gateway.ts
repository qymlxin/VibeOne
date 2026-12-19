import { join } from 'node:path'
import {
  allowedPaths,
  checkTraffic,
  toRouteFile,
} from '../../../packages/contracts/gateway-rules.ts'
import { traffic, type RuntimeVersion } from '../../../packages/contracts/runtime.ts'
import { ensureEdge, edgeReady, edgeFile, reloadEdge, validateEdge } from './edge.ts'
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
function upstreams(profile: GateProfile, version: RuntimeVersion) {
  return traffic.parse(version.traffic).map(({ pool, weight }) => {
    const peer = profile.pools.find((p) => p.pool === pool)
    if (!peer) throw Error('Undeclared pool')
    return { ...peer, weight }
  })
}
async function candidate(profile: GateProfile, digest: string) {
  const root = await verifyBundle(join(profile.home, 'releases'), digest)
  const path = join(root, 'routes', profile.name + '.json')
  const rows = checkTraffic(allowedPaths(profile), JSON.parse(await checkedText(path)))
  const version = { digest, ...toRouteFile(rows) }
  upstreams(profile, version)
  return version
}
function render(profile: GateProfile, version: RuntimeVersion) {
  const { host, name, port, prefix } = profile
  const peers = upstreams(profile, version)
  if (profile.kind === 'caddy' || profile.kind === 'haproxy')
    return edgeFile(profile, peers, version.digest)
  const banner = '# VibeOne ' + version.digest + '\n'
  const key = 'vo_' + name
  if (profile.kind === 'nginx') {
    return (
      banner +
      [
        'upstream ' + key + ' {',
        ...peers.map(
          (peer) => '    server ' + peer.host + ':' + peer.port + ' weight=' + peer.weight + ';',
        ),
        '}',
        'server {',
        '    listen 127.0.0.1:' + port + ';',
        '    server_name ' + host + ';',
        '    if ($host != "' + host + '") { return 404; }',
        ...(prefix === '/' ? [] : ['    location / { return 404; }']),
        '    location ^~ ' + prefix + ' {',
        '        proxy_set_header Host $host;',
        '        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;',
        '        proxy_hide_header X-VibeOne-Release;',
        '        add_header X-VibeOne-Release "' + version.digest + '" always;',
        '        proxy_pass http://' + key + ';',
        '    }',
        '}',
        '',
      ].join('\n')
    )
  }
  const services = Object.fromEntries(
    peers.map((peer) => [
      key + '-' + peer.pool,
      {
        loadBalancer: {
          passHostHeader: true,
          servers: [{ url: 'http://' + peer.host + ':' + peer.port }],
        },
      },
    ]),
  )
  const rule = 'Host(`' + host + '`) && PathPrefix(`' + prefix + '`)'
  const config = {
    http: {
      routers: {
        [key]: { entryPoints: [profile.entryPoint], rule, service: key, middlewares: [key] },
      },
      middlewares: {
        [key]: { headers: { customResponseHeaders: { 'X-VibeOne-Release': version.digest } } },
      },
      services: {
        ...services,
        [key]: {
          weighted: {
            services: peers.map((peer) => ({ name: key + '-' + peer.pool, weight: peer.weight })),
          },
        },
      },
    },
  }
  // JSON is a subset of YAML. Use a watched directory and replace one entire document.
  return banner + JSON.stringify(config, null, 2) + '\n'
}
export async function renderRoute(profile: GateProfile, digest: string) {
  return render(profile, await candidate(profile, digest))
}
export function gatewayDriver(profile: GateProfile, run: Invoke = invoke): Driver {
  const { file, port, host, prefix } = profile
  const path = prefix + profile.probe.slice(1)
  async function peersReady(version: RuntimeVersion) {
    const results = await Promise.all(
      upstreams(profile, version).map((p) => probe(p.port, path, host, p.host)),
    )
    return results.every((result) => result.healthy)
  }
  async function read() {
    if (profile.kind === 'nginx') await checkedText(profile.config, profile.checksum)
    const before = await fileIdentity(file),
      body = await checkedText(file)
    const digest = /^# VibeOne (sha256:[a-f0-9]{64})\n/.exec(body)?.[1]
    if (!digest) throw Error('Unmanaged route file')
    const current = await candidate(profile, digest)
    if (body !== render(profile, current)) throw Error('Route drift')
    const [status, ready, active] = await Promise.all([
      probe(port, path, host),
      peersReady(current),
      profile.kind === 'caddy' || profile.kind === 'haproxy'
        ? edgeReady(profile, run).catch(() => false)
        : true,
    ])
    const identity = await fileIdentity(file)
    if (before !== identity) throw Error('Route changed during inspection')
    return {
      current,
      identity,
      healthy: active && ready && status.healthy && status.release === digest,
    }
  }
  async function inspect(digest: string) {
    const version = await candidate(profile, digest)
    if (profile.kind === 'caddy' || profile.kind === 'haproxy') await ensureEdge(profile, run)
    if (!(await peersReady(version))) throw Error('Unavailable upstream')
    return version
  }
  return {
    read,
    candidate: inspect,
    async apply(previous, next, signal) {
      const desired = render(profile, await inspect(next.digest))
      const baseline = render(profile, previous.current)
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
