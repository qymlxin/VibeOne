// One private Prometheus process and one disposable loopback exporter. No customer targets.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createServer as exporter } from 'node:http'
import { loadConfig } from '../apps/server/config.ts'
import { Probes } from '../apps/server/probes.ts'
import { createServer } from '../apps/server/server.ts'
import { Store } from '../apps/server/store.ts'
import type { Probe } from '../packages/contracts/model.ts'
import { matchesWindow, type PrometheusWindow } from '../packages/contracts/prometheus.ts'
import { localLab } from './local-lab.ts'

assert.equal(process.argv.length, 2, 'Run without arguments, with prometheus on PATH')
const lab = localLab()
const store = new Store(':memory:')
let app: Awaited<ReturnType<typeof createServer>> | undefined
let scrapes = 0

const limit = { operator: 'gte' as const, threshold: 1 }
function policy(scenario: string, expectedSeries = 1): PrometheusWindow {
  return {
    metric: 'vo_ratio',
    labels: [
      { name: 'job', value: 'orders' },
      { name: 'scenario', value: scenario },
    ],
    seconds: 15,
    maxGapSeconds: 4,
    expectedSeries,
  }
}

try {
  const source = await lab.reserve(
    exporter((req, res) => {
      if (req.method !== 'GET' || req.url !== '/metrics') {
        res.writeHead(404).end()
        return
      }
      scrapes++
      res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' })
      res.end(
        [
          '# TYPE vo_ratio gauge',
          'vo_ratio{scenario="good",shard="a"} 1',
          'vo_ratio{scenario="good",shard="b"} 1',
          'vo_ratio{scenario="dip"} ' + (scrapes === 10 ? '0' : '1'),
          ...(scrapes >= 7 && scrapes <= 12 ? [] : ['vo_ratio{scenario="gap"} 1']),
          ...(scrapes > 10 ? [] : ['vo_ratio{scenario="quiet"} 1']),
          '',
        ].join('\n'),
      )
    }),
  )
  const endpoint = await lab.reserve()
  lab.save(
    'prometheus.yml',
    JSON.stringify({
      global: { scrape_interval: '1s', scrape_timeout: '700ms' },
      scrape_configs: [{ job_name: 'orders', static_configs: [{ targets: [source.socket] }] }],
    }),
  )
  await endpoint.release()
  const child = await lab.launch(
    'prometheus',
    [
      '--web.listen-address=' + endpoint.socket,
      '--storage.tsdb.path=data',
      '--config.file=prometheus.yml',
      '--log.level=error',
    ],
    () => {},
  )
  const key = randomBytes(32).toString('hex')
  const common = {
    type: 'prometheus',
    name: 'Service health',
    owner: 'Ops',
    environment: 'lab',
    url: 'http://' + endpoint.socket,
    ...limit,
  }
  const config = loadConfig(
    {
      users: [
        { id: 'admin', key: 'LAB_ADMIN' },
        { id: 'operator', key: 'LAB_OPS' },
      ],
      projects: [
        {
          id: 'WATCH',
          name: 'Prometheus lab',
          members: [
            { id: 'admin', name: 'Admin', roles: ['admin'] },
            { id: 'operator', name: 'Operator', roles: ['operator'] },
          ],
          resources: [
            { ...common, id: 'complete', window: policy('good', 2) },
            { ...common, id: 'instant', query: 'min(vo_ratio{scenario="dip"})' },
            { ...common, id: 'transient', window: policy('dip') },
            { ...common, id: 'interrupted', window: policy('gap') },
            { ...common, id: 'stopped', window: policy('quiet') },
            { ...common, id: 'changed', window: policy('good') },
          ],
        },
      ],
    },
    (name) => (name === 'LAB_OPS' ? key : randomBytes(32).toString('hex')),
  )
  const service = await createServer({ config, store, origin: 'http://127.0.0.1' })
  app = service
  function redacted(value: unknown) {
    const text = JSON.stringify(value)
    assert.ok(
      ![
        key,
        endpoint.socket,
        source.socket,
        '/api/v1/query',
        'vo_ratio',
        'orders',
        'scenario',
        'shard',
        'min(',
      ].some((x) => text.includes(x)),
      'Private query details escaped',
    )
  }
  async function sample(id: string, status: Probe['status'], hint?: RegExp) {
    const response = await service.inject({
      method: 'POST',
      url: '/api/projects/WATCH/probes/' + id,
      headers: { host: '127.0.0.1', authorization: 'Bearer ' + key },
      payload: {},
    })
    assert.equal(response.statusCode, 200)
    const probe = response.json<Probe>()
    redacted(probe)
    assert.equal(probe.status, status, id + ' · ' + probe.summary)
    if (hint) assert.match(probe.summary, hint)
    if (status === 'healthy' && id === 'complete')
      assert.ok(matchesWindow(policy('good', 2), limit, probe.prometheus))
    else assert.equal(probe.prometheus, undefined)
    return probe
  }
  await lab.until('17 local scrapes', () => scrapes >= 17)
  const full = await sample('complete', 'healthy')
  console.log('PASS two series · ' + full.summary)
  await sample('instant', 'healthy', /最低值 1/)
  await sample('transient', 'unhealthy', /最低值 0/)
  console.log('PASS latest value recovered and short violation retained')
  await sample('interrupted', 'unknown', /采样间隔/)
  await sample('stopped', 'unknown', /采样间隔/)
  await sample('changed', 'unknown', /序列数量/)
  console.log('PASS interrupted collection, stopped series and changed cardinality')
  const scheduled = await new Probes().scheduled(config, 'WATCH', config.projects[0]!.resources[0]!)
  assert.equal(scheduled?.status, 'healthy')
  assert.equal(store.count('WATCH', 'probe'), 6)
  redacted(scheduled)
  console.log('PASS isolated scheduled checks')
  await lab.stop(child)
  await sample('complete', 'unknown')
  redacted([store.history('WATCH'), store.list('WATCH', 'probe')])
  console.log('PASS stopped Prometheus and redaction')
} finally {
  await lab.close()
  await app?.close()
  store.close()
}
