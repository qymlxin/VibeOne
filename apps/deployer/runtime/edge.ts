import { join } from 'node:path'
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
type Peer = { pool: string; host: string; port: number; weight: number }

function divisor(a: number, b: number): number {
  return b === 0 ? a : divisor(b, a % b)
}
const admin = 'caddy-admin.sock'
const address = (p: Edge) => 'unix/' + join(p.home, admin)
const unit = (p: Edge) => p.name + '.service'

// Only call with a validated, pinned profile and a resolved traffic list.
export function edgeFile(p: Edge, peers: Peer[], digest: string) {
  const listen = '127.0.0.1:' + p.port
  const banner = '# VibeOne ' + digest
  if (p.kind === 'caddy') {
    const factor = peers.map((x) => x.weight).reduce(divisor)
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
      '\t@workload {',
      '\t\thost ' + p.host,
      '\t\tpath ' + p.prefix + '*',
      '\t}',
      '\thandle @workload {',
      '\t\treverse_proxy ' + peers.map((x) => x.host + ':' + x.port).join(' ') + ' {',
      '\t\t\tlb_policy weighted_round_robin ' + peers.map((x) => x.weight / factor).join(' '),
      '\t\t\theader_up Host ' + p.host,
      '\t\t\theader_down X-VibeOne-Release ' + digest,
      '\t\t}',
      '\t}',
      '\thandle {',
      '\t\trespond 404',
      '\t}',
      '}',
      '',
    ].join('\n')
  }
  const group = 'vo_' + p.name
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
    '    acl approved_path path_beg ' + p.prefix,
    '    http-request return status 404 unless approved_host approved_path',
    '    http-request set-header Host ' + p.host,
    '    default_backend ' + group + '_upstream',
    '',
    'backend ' + group + '_upstream',
    '    balance roundrobin',
    '    http-response set-header X-VibeOne-Release ' + digest,
    ...peers.map(
      (x) => '    server pool_' + x.pool + ' ' + x.host + ':' + x.port + ' weight ' + x.weight,
    ),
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
