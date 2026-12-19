import { allowedPaths, checkTraffic } from '../../../packages/contracts/gateway-rules.ts'
import type { RuntimeVersion } from '../../../packages/contracts/runtime.ts'
import type { GateProfile } from './profile.ts'
import { prefixHeaders, routeIdentities, type Forwarding } from './forwarding.ts'
import { selectedPrefixes } from '../../../packages/contracts/gateway-diff.ts'
import { edgeFile } from './edge.ts'

export type SitePath = Forwarding & {
  prefix: string
  marker?: string
  peers: { pool: string; host: string; port: number; weight: number }[]
}

export function sitePaths(profile: GateProfile, version: RuntimeVersion): SitePath[] {
  const file = version.routes ? { routes: version.routes } : { traffic: version.traffic }
  const allowed = allowedPaths(profile)
  const routes = checkTraffic(allowed, file)
  if (JSON.stringify(version.stripPrefixes) !== JSON.stringify(selectedPrefixes(allowed)))
    throw Error('Forwarding policy mismatch')
  const identities = routeIdentities(allowed)
  return routes
    .map(({ prefix, traffic }, i) => ({
      prefix,
      ...identities[i]!,
      peers: traffic.map(({ pool, weight }) => {
        const peer = profile.pools.find((p) => p.pool === pool)
        if (!peer) throw Error('Undeclared pool')
        return { ...peer, weight }
      }),
    }))
    .sort((a, b) => b.prefix.length - a.prefix.length)
}

function nginxPath(key: string, route: SitePath, digest: string) {
  const { marker, prefix } = route
  function block(location: string) {
    return [
      '    location ' + location + ' {',
      '        proxy_set_header Host $host;',
      '        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;',
      ...prefixHeaders(route).map(
        ([key, value]) => '        proxy_set_header ' + key + ' ' + (value || '""') + ';',
      ),
      ...(route.forwardedPrefix ? ['        proxy_redirect off;'] : []),
      '        proxy_hide_header X-VibeOne-Release;',
      '        add_header X-VibeOne-Release "' + digest + '" always;',
      ...(marker
        ? [
            '        proxy_hide_header X-VibeOne-Route;',
            '        add_header X-VibeOne-Route "' + marker + '" always;',
          ]
        : []),
      '        proxy_pass http://' + key + (route.forwardedPrefix ? '/' : '') + ';',
      '    }',
    ]
  }
  // A slash-terminated proxy location would otherwise redirect the bare segment.
  return [
    ...(marker && prefix !== '/' ? block('= ' + prefix.slice(0, -1)) : []),
    ...block('^~ ' + prefix),
  ]
}

export function renderSite(profile: GateProfile, version: RuntimeVersion) {
  const paths = sitePaths(profile, version)
  const { host, name, port } = profile
  const { digest } = version
  if (profile.kind === 'caddy' || profile.kind === 'haproxy')
    return edgeFile(profile, paths, digest)
  const banner = '# VibeOne ' + digest + '\n'
  const group = ({ marker }: SitePath) => 'vo_' + name + (marker ? '_' + marker : '')
  if (profile.kind === 'nginx')
    return (
      banner +
      [
        ...paths.flatMap((route) => [
          'upstream ' + group(route) + ' {',
          ...route.peers.map(
            (peer) => '    server ' + peer.host + ':' + peer.port + ' weight=' + peer.weight + ';',
          ),
          '}',
        ]),
        'server {',
        '    listen 127.0.0.1:' + port + ';',
        '    server_name ' + host + ';',
        '    if ($host != "' + host + '") { return 404; }',
        ...(paths.some((r) => r.prefix === '/') ? [] : ['    location / { return 404; }']),
        ...paths.flatMap((route) => nginxPath(group(route), route, digest)),
        '}',
        '',
      ].join('\n')
    )
  const routers: Record<string, unknown> = {},
    middlewares: Record<string, unknown> = {},
    services: Record<string, unknown> = {}
  for (const route of paths) {
    const { prefix, marker, peers } = route
    const key = group(route)
    const slash = 'PathPrefix(`' + prefix + '`)'
    const match =
      marker && prefix !== '/' ? '(Path(`' + prefix.slice(0, -1) + '`) || ' + slash + ')' : slash
    const rule = 'Host(`' + host + '`) && ' + match
    routers[key] = {
      entryPoints: [profile.entryPoint],
      rule,
      ...(marker ? { priority: 100 + prefix.length } : {}),
      service: key,
      middlewares: route.forwardedPrefix ? [key + '-strip', key] : [key],
    }
    if (route.forwardedPrefix)
      middlewares[key + '-strip'] = { stripPrefix: { prefixes: [route.forwardedPrefix] } }
    middlewares[key] = {
      headers: {
        ...(route.forwardedPrefix !== undefined
          ? { customRequestHeaders: Object.fromEntries(prefixHeaders(route)) }
          : {}),
        customResponseHeaders: {
          'X-VibeOne-Release': digest,
          ...(marker ? { 'X-VibeOne-Route': marker } : {}),
        },
      },
    }
    for (const peer of peers)
      services[key + '-' + peer.pool] = {
        loadBalancer: {
          passHostHeader: true,
          servers: [{ url: 'http://' + peer.host + ':' + peer.port }],
        },
      }
    services[key] = {
      weighted: {
        services: peers.map((peer) => ({ name: key + '-' + peer.pool, weight: peer.weight })),
      },
    }
  }
  return banner + JSON.stringify({ http: { routers, middlewares, services } }, null, 2) + '\n'
}
