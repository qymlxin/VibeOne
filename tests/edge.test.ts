import assert from 'node:assert/strict'
import test from 'node:test'
import { edgeFile, validateEdge, edgeReady, reloadEdge } from '../apps/deployer/runtime/edge.ts'
import type { Invoke } from '../apps/deployer/runtime/platform.ts'
const base = {
  name: 'orders',
  home: '/srv/orders',
  prefix: '/orders/',
  host: 'shop.example',
  port: 8088,
  file: '/srv/edge/orders.cfg',
}
const pools = [
  { pool: 'blue', host: '127.0.0.1', port: 9001, weight: 25 },
  { pool: 'green', host: '127.0.0.1', port: 9002, weight: 75 },
]
const digest = 'sha256:' + 'f'.repeat(64)
test('Caddy uses a private admin and a reduced weight cycle with an explicit fallback', async () => {
  const p = { ...base, kind: 'caddy' as const, file: '/srv/edge/orders.caddyfile' }
  const file = edgeFile(p, [{ prefix: p.prefix, peers: pools }], digest)
  for (const rule of [
    'admin unix//srv/orders/caddy-admin.sock',
    'bind 127.0.0.1',
    'host shop.example',
    'path /orders/*',
    'respond 404',
    'lb_policy weighted_round_robin 1 3',
    'header_down X-VibeOne-Release ' + digest,
  ])
    assert.ok(file.includes(rule))
  await validateEdge(
    p,
    async (command, args) => {
      assert.equal(command, 'caddy')
      assert.deepEqual(args, ['validate', '--config', p.file, '--adapter', 'caddyfile'])
      return ''
    },
    new AbortController().signal,
  )
})
test('HAProxy validates only the managed file and reloads only the named user service', async () => {
  const p = { ...base, kind: 'haproxy' as const }
  const file = edgeFile(p, [{ prefix: p.prefix, peers: pools }], digest)
  for (const rule of [
    'master-worker',
    'bind 127.0.0.1:8088',
    'hdr(host) -i shop.example',
    'path_beg /orders/',
    'return status 404 unless approved_host approved_path',
    'server pool_green 127.0.0.1:9002 weight 75',
    'http-response set-header X-VibeOne-Release ' + digest,
  ])
    assert.ok(file.includes(rule))
  const commands: string[][] = []
  const run: Invoke = async (program, args) => {
    commands.push([program, ...args])
    return 'active'
  }
  assert.ok(await edgeReady(p, run))
  const signal = new AbortController().signal
  await validateEdge(p, run, signal)
  await reloadEdge(p, run, signal)
  assert.deepEqual(commands, [
    ['systemctl', '--user', 'is-active', 'orders.service'],
    ['haproxy', '-c', '-f', base.file],
    ['systemctl', '--user', 'reload', 'orders.service'],
  ])
})
