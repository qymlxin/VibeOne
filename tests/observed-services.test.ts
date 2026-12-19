import test from 'node:test'
import assert from 'node:assert/strict'
import { measure } from '../apps/server/probes.ts'
import { fixture, loopback, testKey, settings } from './fixtures.ts'
import { loadConfig } from '../apps/server/config.ts'

const base = {
  id: 'probe',
  name: 'Search',
  environment: 'stage',
  owner: 'Operations',
  bearer: 'OBSERVABILITY',
}
test('search checks use the cluster API without materializing cluster details', async (t) => {
  let code = 200,
    data: unknown
  const requests: {
    path: string | undefined
    method: string | undefined
    auth: string | undefined
  }[] = []
  const service = await loopback(t, (req, res) => {
    requests.push({ path: req.url, method: req.method, auth: req.headers.authorization })
    res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(data))
  })
  const { project, config } = fixture(t, {
    resources: [{ ...base, url: service + '/private/', type: 'search' }],
  })
  const target = project.resources[0]!
  assert.equal(target.type, 'search')
  const details = { cluster_name: 'do-not-expose', number_of_nodes: 2, timed_out: false }
  const check = async (status: string, patch: Partial<typeof target> = {}) => {
    const reading = await measure(config, { ...target, ...patch })
    assert.equal(reading.status, status)
    assert.doesNotMatch(JSON.stringify(reading), /private|do-not-expose|test-only/)
  }
  data = { ...details, status: 'green' }
  await check('healthy')
  data = { ...details, status: 'yellow' }
  await check('unhealthy')
  await check('healthy', { minimum: 'yellow', scheme: 'ApiKey' })
  for (const [index, item] of requests.entries()) {
    assert.deepEqual(item, {
      path: '/private/_cluster/health?timeout=5s',
      method: 'GET',
      auth: (index === 2 ? 'ApiKey ' : 'Bearer ') + testKey(base.bearer),
    })
  }
  data = { ...details, status: 'red' }
  await check('unhealthy', { minimum: 'yellow' })
  for (data of [
    { ...details, status: 'green', timed_out: true },
    { ...details, status: 'gray' },
    { ...details, status: 'green', number_of_nodes: 0 },
    { status: 'green' },
  ])
    await check('unknown')
  data = { ...details, status: 'green' }
  for (code of [206, 403, 503]) await check('unknown')
})
test('Tempo uses seconds, exclusive tenant identity, finite result count and no returned trace metadata', async (t) => {
  const query = '{ resource.service.name = "sensitive" && status = error }'
  const calls: { path: string; auth?: string; tenant?: string | string[] }[] = []
  let code = 200,
    data: unknown
  const service = await loopback(t, (req, res) => {
    calls.push({
      path: req.url!,
      auth: req.headers.authorization,
      tenant: req.headers['x-scope-orgid'],
    })
    res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(data))
  })
  const { project, config } = fixture(t, {
    resources: [{ ...base, url: service, type: 'tempo', query, tenant: 'tenant.02' }],
  })
  const target = project.resources[0]!
  assert.equal(target.type, 'tempo')
  const trace = {
    traceID: 'a1'.repeat(16),
    rootServiceName: 'sensitive',
    spanSets: [{ data: 'marker' }],
  }
  const check = async (status: string, patch: Partial<typeof target> = {}) => {
    const reading = await measure(config, { ...target, ...patch })
    assert.equal(reading.status, status)
    assert.doesNotMatch(JSON.stringify(reading), /a1a1|marker|sensitive|tenant|test-only/)
    return reading.summary
  }
  const metrics = { totalJobs: 3, completedJobs: 3 }
  data = { traces: [], metrics }
  await check('healthy')
  const path = new URL(calls[0]!.path, service)
  assert.equal(path.pathname, '/api/search')
  const params = path.searchParams
  assert.equal(params.get('q'), query)
  assert.equal(params.get('limit'), '1')
  assert.equal(Number(params.get('end')) - Number(params.get('start')), 900)
  assert.ok(Math.abs(Number(params.get('end')) - Date.now() / 1000) < 10)
  assert.equal(calls[0]!.tenant, 'tenant.02')
  assert.equal(calls[0]!.auth, 'Bearer ' + testKey(base.bearer))
  data = { traces: [trace], metrics }
  assert.match(await check('unhealthy'), /至少 1/)
  await check('healthy', { maxTraces: 1, tenant: undefined })
  assert.equal(calls.at(-1)!.tenant, undefined)
  data = { traces: [trace, trace], metrics }
  await check('unknown', { maxTraces: 1 })
  assert.match(await check('healthy', { maxTraces: 2 }), /匹配 1/)
  for (data of [
    {},
    { traces: [] },
    { traces: [], metrics: {} },
    { traces: [], metrics: { completedJobs: 0, totalJobs: 0 } },
    { metrics },
    { traces: [{ traceID: 'x' }], metrics },
    { traces: [], metrics: { ...metrics, failedJobs: 1 } },
    { traces: [], metrics: { ...metrics, completedJobs: 1 } },
    { traces: [], partial: true, metrics },
    { traces: [], warnings: ['error'], metrics },
  ])
    await check('unknown')
  data = { traces: [], metrics }
  code = 206
  await check('unknown')
})
test('trace and cluster resources require trusted preconfigured endpoints and bounded reads', () => {
  const tempo = { ...base, type: 'tempo', url: 'https://trace.example', query: '{status=error}' }
  for (const patch of [
    { tenant: 'one|two' },
    { tenant: 'a\nb' },
    { maxTraces: 100 },
    { maxTraces: -1 },
    { windowMinutes: 0 },
    { windowMinutes: 1441 },
    { url: 'https://trace.example/?secret=1' },
    { url: 'http://trace.example' },
    { bearer: undefined },
    { query: ' ' },
  ]) {
    const config = settings()
    Object.assign(config.projects[0]!, { resources: [{ ...tempo, ...patch }] })
    assert.throws(() => loadConfig(config, testKey), JSON.stringify(patch))
  }
})
