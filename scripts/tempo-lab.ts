// Real loopback OTLP/HTTP delivery and multi-tenant Tempo search. No external collector.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { loadConfig } from '../apps/server/config.ts'
import { measure } from '../apps/server/probes.ts'
import { localLab } from './local-lab.ts'
const lab = localLab()
let diagnostics = ''
const marker = randomBytes(16).toString('hex')
const traceId = randomBytes(16).toString('hex')
const tenant = 'orders'
const headers = { 'X-Scope-OrgID': tenant, 'Content-Type': 'application/json' }
try {
  const http = await lab.reserve(),
    grpc = await lab.reserve(),
    otlp = await lab.reserve(),
    ring = await lab.reserve()
  const url = 'http://' + http.socket
  lab.save(
    'tempo.yaml',
    JSON.stringify({
      multitenancy_enabled: true,
      live_store: {
        shutdown_marker_dir: lab.scratch + '/shutdown',
        wal: { path: lab.scratch + '/live' },
      },
      block_builder: { wal: { path: lab.scratch + '/builder' } },
      backend_scheduler: { local_work_path: lab.scratch + '/scheduler' },
      usage_report: { reporting_enabled: false },
      server: {
        http_listen_address: lab.host,
        http_listen_port: http.port,
        grpc_listen_address: lab.host,
        grpc_listen_port: grpc.port,
        log_level: 'error',
      },
      memberlist: { bind_addr: [lab.host], bind_port: ring.port },
      distributor: { receivers: { otlp: { protocols: { http: { endpoint: otlp.socket } } } } },
      storage: {
        trace: {
          backend: 'local',
          wal: { path: lab.scratch + '/wal' },
          local: { path: lab.scratch + '/blocks' },
        },
      },
    }),
  )
  const config = loadConfig(
    {
      users: [{ id: 'admin', key: 'ADMIN_KEY' }],
      projects: [
        {
          id: 'LAB',
          name: 'Tempo',
          members: [{ id: 'admin', name: 'Operator', roles: ['admin'] }],
          environments: [
            { id: 'live', name: 'Lab', production: false, delivery: 'manual', checks: ['traces'] },
          ],
          resources: [
            {
              id: 'traces',
              type: 'tempo',
              name: 'Error traces',
              owner: 'Operations',
              environment: 'live',
              url,
              bearer: 'TRACES_READ',
              tenant,
              query: '{ resource.service.name = "orders" && status = error }',
            },
          ],
        },
      ],
    },
    () => randomBytes(32).toString('hex'),
  )
  const resource = config.projects[0]!.resources[0]!
  assert.equal(resource.type, 'tempo')
  await Promise.all([http, grpc, otlp, ring].map((port) => port.release()))
  const tempo = await lab.launch(
    'tempo',
    ['-config.file=' + lab.scratch + '/tempo.yaml'],
    (part) => {
      diagnostics = (diagnostics + part).slice(-1200)
    },
  )
  await lab.until('Tempo readiness', async () => {
    const result = await fetch(url + '/ready', { signal: AbortSignal.timeout(1500) }).catch(
      () => null,
    )
    await result?.body?.cancel()
    return result?.ok === true
  })
  const check = async (tenant: string, maxTraces = 0) => {
    const result = await measure(config, { ...resource, tenant, maxTraces })
    for (const hidden of [marker, traceId, resource.query, config.secret(resource.bearer)])
      assert.ok(!JSON.stringify(result).includes(hidden))
    return result
  }
  assert.equal((await check(tenant)).status, 'healthy')
  const now = Date.now()
  const push = await fetch('http://' + otlp.socket + '/v1/traces', {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(5000),
    body: JSON.stringify({
      resourceSpans: [
        {
          resource: { attributes: [{ key: 'service.name', value: { stringValue: 'orders' } }] },
          scopeSpans: [
            {
              scope: { name: 'lab' },
              spans: [
                {
                  traceId,
                  spanId: randomBytes(8).toString('hex'),
                  kind: 2,
                  name: marker,
                  startTimeUnixNano: String(now - 3000) + '000000',
                  endTimeUnixNano: String(now - 2000) + '000000',
                  status: { code: 2 },
                },
              ],
            },
          ],
        },
      ],
    }),
  })
  await push.body?.cancel()
  assert.equal(push.status, 200)
  await lab.until('OTLP delivery', async () => (await check(tenant)).status === 'unhealthy')
  assert.equal((await check(tenant, 1)).status, 'healthy')
  assert.equal((await check('different')).status, 'healthy')
  await lab.stop(tempo)
  assert.equal((await check(tenant)).status, 'unknown')
  console.info(
    'Tempo · OTLP error, tenant separation, threshold, summary redaction and service outage passed',
  )
} catch (error) {
  console.error(diagnostics)
  throw error
} finally {
  await lab.close()
}
