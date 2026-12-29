// Optional Linux integration exercise. Only disposable loopback endpoints.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { loadConfig } from '../apps/server/config.ts'
import { createServer } from '../apps/server/server.ts'
import { Store } from '../apps/server/store.ts'
import { localLab } from './local-lab.ts'

assert.equal(process.platform, 'linux', 'Run on Linux with node_exporter and loki on PATH')
const lab = localLab()
const store = new Store(':memory:')
let diagnostics = ''
const marker = randomBytes(16).toString('hex')
let app: Awaited<ReturnType<typeof createServer>> | undefined
try {
  const metrics = await lab.reserve(),
    http = await lab.reserve(),
    grpc = await lab.reserve()
  const exporter = 'http://' + metrics.socket + '/metrics'
  const loki = 'http://' + http.socket
  lab.save(
    'loki.yaml',
    JSON.stringify({
      auth_enabled: false,
      analytics: { reporting_enabled: false },
      server: {
        log_level: 'error',
        http_listen_address: lab.host,
        http_listen_port: http.port,
        grpc_listen_address: lab.host,
        grpc_listen_port: grpc.port,
      },
      common: {
        path_prefix: lab.scratch + '/data',
        instance_addr: lab.host,
        replication_factor: 1,
        storage: {
          filesystem: {
            chunks_directory: lab.scratch + '/chunks',
            rules_directory: lab.scratch + '/rules',
          },
        },
        ring: { kvstore: { store: 'inmemory' } },
      },
      schema_config: {
        configs: [
          {
            from: '2024-01-01',
            store: 'tsdb',
            object_store: 'filesystem',
            schema: 'v13',
            index: { prefix: 'index_', period: '24h' },
          },
        ],
      },
    }),
  )
  await metrics.release()
  const node = await lab.launch('node_exporter', [
    '--web.listen-address=' + metrics.socket,
    '--collector.disable-defaults',
    '--collector.meminfo',
    '--log.level=error',
  ])
  await http.release()
  await grpc.release()
  // Loki writes transient ring and shutdown messages even during a passing run.
  const logs = await lab.launch('loki', ['-config.file=loki.yaml'], (part) => {
    diagnostics = (diagnostics + part).slice(-4096)
  })
  await lab.until('node_exporter and Loki readiness', async () => {
    for (const url of [exporter, loki + '/ready']) {
      const response = await fetch(url, {
        redirect: 'error',
        signal: AbortSignal.timeout(1200),
      }).catch(() => undefined)
      await response?.body?.cancel()
      if (!response?.ok) return false
    }
    return true
  })
  const key = randomBytes(32).toString('hex')
  const base = { name: 'Resource', environment: 'live', owner: 'Ops' }
  const stream = {
    ...base,
    type: 'loki',
    url: loki,
    query: '{service_name="orders"} |= "ERROR"',
    windowMinutes: 5,
  }
  const config = loadConfig(
    {
      users: [
        { id: 'operator', key: 'OPS_KEY' },
        { id: 'admin', key: 'ADMIN_KEY' },
      ],
      projects: [
        {
          id: 'SHOP',
          name: 'Resource lab',
          members: [
            { id: 'operator', name: 'Operator', roles: ['operator'] },
            { id: 'admin', name: 'Admin', roles: ['admin'] },
          ],
          resources: [
            { ...base, id: 'linux', type: 'node', url: exporter },
            { ...stream, id: 'strict', maxLines: 0 },
            { ...stream, id: 'tolerant', maxLines: 1 },
          ],
        },
      ],
    },
    (name) => (name === 'OPS_KEY' ? key : randomBytes(32).toString('hex')),
  )
  const service = await createServer({ config, store, origin: 'http://127.0.0.1' })
  app = service
  async function sample(id: string) {
    const response = await service.inject({
      method: 'POST',
      url: '/api/projects/SHOP/probes/' + id,
      headers: { host: '127.0.0.1', authorization: 'Bearer ' + key },
    })
    assert.equal(response.statusCode, 200)
    assert.ok(!response.body.includes(marker))
    return response.json<{ status: string; summary: string }>()
  }
  const memory = await sample('linux')
  assert.match(memory.summary, /\d+\.\d%/)
  assert.ok(['healthy', 'unhealthy'].includes(memory.status))
  console.log('Linux memory •', memory.summary)
  assert.equal((await sample('strict')).status, 'healthy')
  const stamp = (BigInt(Date.now() - 500) * 1000000n).toString()
  const push = await fetch(loki + '/loki/api/v1/push', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
    body: JSON.stringify({
      streams: [{ stream: { service_name: 'orders' }, values: [[stamp, 'ERROR ' + marker]] }],
    }),
  })
  await push.body?.cancel()
  assert.equal(push.status, 204)
  await lab.until('synthetic error in Loki', async () => {
    const result = await sample('strict')
    return result.status === 'unhealthy' && result.summary.includes('匹配 1+ 条')
  })
  const recovery = await sample('tolerant')
  assert.equal(recovery.status, 'healthy')
  assert.match(recovery.summary, /匹配 1 条/)
  await Promise.all([lab.stop(logs), lab.stop(node)])
  assert.equal((await sample('linux')).status, 'unknown')
  assert.equal((await sample('strict')).status, 'unknown')
  assert.ok(!JSON.stringify([store.list('SHOP', 'probe'), store.history('SHOP')]).includes(marker))
  console.log(
    'PASS • LogQL thresholds, no raw log in evidence or audit, disconnects reported as unknown',
  )
} catch (error) {
  if (diagnostics) console.error(diagnostics.replaceAll(marker, '[redacted]'))
  throw error
} finally {
  await lab.close()
  await app?.close()
  store.close()
}
