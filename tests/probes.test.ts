import test from 'node:test'
import assert from 'node:assert/strict'
import { measure, Probes } from '../apps/server/probes.ts'
import { fixture, loopback } from './fixtures.ts'
import type { ResourceConfig } from '../apps/server/config.ts'

const facts = { id: 'one', name: 'test', environment: 'stage', owner: 'ops' }
test('fixed read-only Kubernetes, Prometheus, Loki and host probes report only evidence', async (t) => {
  let ready = 1,
    value = '0.995',
    stale = false,
    errors = 0
  const paths: string[] = []
  const url = await loopback(t, (request, res) => {
    const parsed = new URL(request.url!, 'http://localhost')
    paths.push(request.method + ' ' + parsed.pathname)
    if (parsed.pathname === '/metrics')
      return res.end('node_memory_MemTotal_bytes 1000\nnode_memory_MemAvailable_bytes 74\n')
    const json = parsed.pathname.includes('deployments')
      ? {
          kind: 'Deployment',
          metadata: { generation: 2, namespace: 'production', name: 'api' },
          spec: { replicas: 2 },
          status: {
            observedGeneration: 2,
            replicas: 2,
            readyReplicas: ready,
            updatedReplicas: 2,
            availableReplicas: 2,
          },
        }
      : parsed.pathname.startsWith('/loki/')
        ? {
            status: 'success',
            data: {
              resultType: 'streams',
              result: [
                { values: Array.from({ length: errors }, () => ['1', 'sensitive user data']) },
              ],
            },
          }
        : {
            status: 'success',
            data: {
              resultType: 'vector',
              result: [{ value: [stale ? 1 : Date.now() / 1000, value] }],
            },
          }
    res.end(JSON.stringify(json))
  })
  const { config } = fixture(t)
  const k8s: ResourceConfig = {
    ...facts,
    url,
    type: 'kubernetes',
    namespace: 'production',
    deployment: 'api',
  }
  const prom: ResourceConfig = {
    ...facts,
    url,
    type: 'prometheus',
    query: 'success_rate',
    threshold: 0.99,
    operator: 'gte',
  }
  const loki: ResourceConfig = {
    ...facts,
    url,
    type: 'loki',
    query: '{app="orders"} |= "error"',
    windowMinutes: 5,
    maxLines: 0,
  }
  assert.equal((await measure(config, k8s)).status, 'unhealthy')
  ready = 2
  assert.equal((await measure(config, k8s)).status, 'healthy')
  assert.equal((await measure(config, prom)).status, 'healthy')
  value = 'NaN'
  assert.equal((await measure(config, prom)).status, 'unknown')
  value = '0.2'
  assert.equal((await measure(config, prom)).status, 'unhealthy')
  stale = true
  assert.equal((await measure(config, prom)).status, 'unknown')
  assert.equal((await measure(config, loki)).status, 'healthy')
  errors = 2
  const finding = await measure(config, loki)
  assert.equal(finding.status, 'unhealthy')
  assert.doesNotMatch(finding.summary, /sensitive/)
  assert.equal(
    (await measure(config, { ...facts, url: url + '/metrics', type: 'node' })).status,
    'healthy',
  )
  assert.deepEqual(
    [...new Set(paths)],
    [
      'GET /apis/apps/v1/namespaces/production/deployments/api',
      'GET /api/v1/query',
      'GET /loki/api/v1/query_range',
      'GET /metrics',
    ],
  )
})
test('redirects and missing target are blocked, failures recorded without upstream body', async (t) => {
  let requests = 0
  const url = await loopback(t, (_req, res) => {
    requests++
    res.writeHead(302, { location: '/other' }).end('secret')
  })
  const { store, config, project, member } = fixture(t, {
    resources: [{ ...facts, id: 'probe', url, type: 'http' }],
  })
  const probes = new Probes()
  const ctx = { project, store, member: member('operator') }
  await assert.rejects(probes.run({ ...ctx, member: member('viewer') }, config, 'probe'), /权限/)
  await assert.rejects(probes.run(ctx, config, 'unbound'), /配置/)
  const result = await probes.run(ctx, config, 'probe')
  assert.equal(result.status, 'unknown')
  assert.equal(requests, 1)
  assert.doesNotMatch(JSON.stringify(store.history('ONE')), /secret|http:/)
})
