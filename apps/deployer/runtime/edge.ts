import { join } from 'node:path'
import { prefixHeaders } from './forwarding.ts'
import type { SitePath } from './sites.ts'
import { localSocket, type Invoke } from './platform.ts'

interface Edge {
  name: string
  port: number
  home: string
  file: string
  prefix: string
  host: string
  kind: 'haproxy' | 'caddy'
}

function divisor(a: number, b: number): number {
  return b === 0 ? a : divisor(b, a % b)
}
const admin = 'caddy-admin.sock'
const address = (p: Edge) => 'unix/' + join(p.home, admin)
const unit = (p: Edge) => p.name + '.service'

function caddyProxy(p: Edge, route: SitePath, digest: string) {
  const { peers, marker, forwardedPrefix } = route
  const factor = peers.map((x) => x.weight).reduce(divisor)
  const proxy = [
    '\t\treverse_proxy ' +
      (marker && !forwardedPrefix ? '@' + marker + ' ' : '') +
      peers.map((x) => x.host + ':' + x.port).join(' ') +
      ' {',
    '\t\t\tlb_policy weighted_round_robin ' + peers.map((x) => x.weight / factor).join(' '),
    '\t\t\theader_up Host ' + p.host,
    ...prefixHeaders(route).map(
      ([name, value]) => '\t\t\theader_up ' + (value ? name + ' ' + value : '-' + name),
    ),
    '\t\t\theader_down X-VibeOne-Release ' + digest,
    ...(marker ? ['\t\t\theader_down X-VibeOne-Route ' + marker] : []),
    '\t\t}',
  ]
  if (!forwardedPrefix) return proxy
  return [
    '\t\troute @' + marker + ' {',
    '\t\t\turi strip_prefix ' + forwardedPrefix,
    ...proxy.map((line) => '\t' + line),
    '\t\t}',
  ]
}

// Only call with a validated, pinned profile and resolved traffic groups.
export function edgeFile(p: Edge, paths: SitePath[], digest: string) {
  const listen = '127.0.0.1:' + p.port
  const banner = '# VibeOne ' + digest
  const marked = paths.some((r) => r.marker)
  if (p.kind === 'caddy') {
    // The normal path matcher ignores case. Generate anchored RE2 patterns only
    // from validated literal segments, and retain order with a route block.
    const routes = marked
      ? [
          ...paths.flatMap(({ marker, prefix }) => [
            '\t@' + marker + ' {',
            '\t\thost ' + p.host,
            '\t\tpath_regexp ' +
              marker +
              ' ' +
              (prefix === '/' ? '^/' : '^' + prefix.slice(0, -1) + '(/|$)'),
            '\t}',
          ]),
          '\troute {',
          ...paths.flatMap((r) => caddyProxy(p, r, digest)),
          '\t\trespond 404',
          '\t}',
        ]
      : [
          '\t@workload {',
          '\t\thost ' + p.host,
          '\t\tpath ' + p.prefix + '*',
          '\t}',
          '\thandle @workload {',
          ...caddyProxy(p, paths[0]!, digest),
          '\t}',
          '\thandle {',
          '\t\trespond 404',
          '\t}',
        ]
    return [
      banner,
      '{',
      '\tadmin ' + address(p),
      '\tauto_https off',
      '\tpersist_config off',
      '}',
      '',
      'http://:' + p.port + ' {',
      '\tbind 127.0.0.1',
      ...routes,
      '}',
      '',
    ].join('\n')
  }
  const group = 'vo_' + p.name
  const backend = ({ marker }: SitePath) => group + '_' + (marker ?? 'upstream')
  const frontend = marked
    ? [
        ...paths.flatMap(({ marker, prefix }) => [
          '    acl approved_' + marker + ' path_beg ' + prefix,
          ...(prefix === '/'
            ? []
            : ['    acl approved_' + marker + ' path -m str ' + prefix.slice(0, -1)]),
        ]),
        '    http-request return status 404 unless approved_host',
        '    http-request return status 404 unless ' +
          paths.map((r) => 'approved_' + r.marker).join(' or '),
        '    http-request set-header Host ' + p.host,
        ...paths.map((r) => '    use_backend ' + backend(r) + ' if approved_' + r.marker),
      ]
    : [
        '    acl approved_path path_beg ' + p.prefix,
        '    http-request return status 404 unless approved_host approved_path',
        '    http-request set-header Host ' + p.host,
        '    default_backend ' + group + '_upstream',
      ]
  return [
    banner,
    'global',
    '    master-worker',
    '    hard-stop-after 60s',
    '',
    'defaults',
    '    mode http',
    '    timeout connect 5s',
    '    timeout client 60s',
    '    timeout server 60s',
    '    timeout http-request 10s',
    '',
    'frontend ' + group,
    '    bind ' + listen,
    '    acl approved_host hdr(host) -i ' + p.host + ' ' + p.host + ':' + p.port,
    ...frontend,
    ...paths.flatMap((r) => [
      '',
      'backend ' + backend(r),
      '    balance roundrobin',
      ...prefixHeaders(r).map(
        ([name, value]) =>
          '    http-request ' + (value ? 'set-header ' + name + ' ' + value : 'del-header ' + name),
      ),
      ...(r.forwardedPrefix
        ? [
            '    http-request set-path / if { path -m str ' + r.forwardedPrefix + ' }',
            '    http-request replace-path ^' + r.prefix + '(.*)$ /\\1',
          ]
        : []),
      '    http-response set-header X-VibeOne-Release ' + digest,
      ...(r.marker ? ['    http-response set-header X-VibeOne-Route ' + r.marker] : []),
      ...r.peers.map(
        (x) => '    server pool_' + x.pool + ' ' + x.host + ':' + x.port + ' weight ' + x.weight,
      ),
    ]),
    '',
  ].join('\n')
}

export async function ensureEdge(p: Edge, run: Invoke) {
  if (p.kind === 'haproxy') {
    if (
      (await run('systemctl', ['--user', 'show', '--value', '--property=CanReload', unit(p)])) !==
      'yes'
    )
      throw Error('HAProxy user unit needs a reload action')
    return
  }
  const modules = await run('caddy', ['list-modules'])
  if (
    !modules.split(/\r?\n/).includes('http.reverse_proxy.selection_policies.weighted_round_robin')
  )
    throw Error('Caddy needs weighted_round_robin')
}
export async function edgeReady(p: Edge, run: Invoke) {
  if (p.kind === 'haproxy')
    return (await run('systemctl', ['--user', 'is-active', unit(p)])) === 'active'
  await localSocket(p.home, admin)
  return true
}
export async function validateEdge(p: Edge, run: Invoke, signal: AbortSignal) {
  if (p.kind === 'haproxy') await run('haproxy', ['-c', '-f', p.file], { signal })
  else await run('caddy', ['validate', '--config', p.file, '--adapter', 'caddyfile'], { signal })
}
export async function reloadEdge(p: Edge, run: Invoke, signal: AbortSignal) {
  if (p.kind === 'haproxy')
    await run('systemctl', ['--user', 'reload', unit(p)], { signal, seconds: 60 })
  else {
    await localSocket(p.home, admin)
    await run(
      'caddy',
      ['reload', '--config', p.file, '--adapter', 'caddyfile', '--address', address(p)],
      { signal, seconds: 60 },
    )
  }
}
