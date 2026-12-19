import test from 'node:test'
import assert from 'node:assert/strict'
import { scenario, testKey } from './fixtures.ts'
import { createServer } from '../apps/server/server.ts'
import { Runs } from '../apps/server/runs.ts'
import { metrics } from '../apps/server/metrics.ts'
import { resourceRevision } from '../apps/server/probes.ts'

test('scrapes require the configured machine scope and expose only fixed labels', async (t) => {
  const { store, project, config, id } = scenario(t, { metricsKey: 'PROM_READ' })
  config.projects.push({ ...project, id: 'TWO', metricsKey: 'INTAKE_KEY' })
  store.atomic(() => {
    for (const key of ['ONE', 'TWO', 'TWO'])
      store.insert(key, 'incident', {
        origin: 'manual',
        severity: 'critical',
        title: 'Private incident',
        detail: 'Private alert',
        status: 'open',
      })
  })
  const host = 'local.example.org'
  const app = await createServer({ store, config, origin: 'https://' + host })
  t.after(() => app.close())
  const scrape = (token: string, p = 'ONE') =>
    app.inject({
      url: '/api/metrics/' + p,
      headers: { host, authorization: 'Bearer ' + testKey(token) },
    })
  for (const key of ['ALERT_KEY', 'INTAKE_KEY', 'USER_ADMIN', 'RUNNER_KEY'])
    assert.equal((await scrape(key)).statusCode, 401)
  assert.equal((await scrape('PROM_READ', 'TWO')).statusCode, 401)
  const response = await scrape('PROM_READ')
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.match(String(response.headers['content-type']), /^text\/plain; version=0.0.4/)
  assert.equal(response.body.endsWith('\n'), true)
  assert.equal(response.body.match(/^# TYPE .+ gauge$/gm)?.length, 10)
  assert.match(response.body, /vibeone_withdrawn_requirements 0\n/)
  assert.match(response.body, /vibeone_resource_monitors\{state="waiting"\} 0\n/)
  assert.match(response.body, /vibeone_unresolved_incidents\{severity="critical"\} 1\n/)
  assert.match(response.body, /vibeone_requirements\{stage="definition"\} 1\n/)
  assert.ok(!response.body.includes(id))
  assert.doesNotMatch(response.body, /Private|https:|test-only|订单|PROM_READ/)
  assert.equal(store.count('ONE', 'probe'), 0)
})
test('scrapes distinguish old, changed and absent samples and expire SDK availability', (t) => {
  let now = Date.now()
  const { store, project, member } = scenario(t, { metricsKey: 'PROM_READ' }, () =>
    new Date(now).toISOString(),
  )
  const runs = new Runs(store)
  const read = () => metrics(store, project, runs)
  const resource = project.resources[0]!
  assert.match(read(), /vibeone_resources\{state="unchecked"\} 1/)
  runs.claim(project, 'worker', ['claude'])
  store.atomic(() =>
    store.insert('ONE', 'probe', {
      resource: resource.id,
      startedAt: store.now(),
      resourceRevision: resourceRevision(resource),
      latencyMs: 2,
      summary: 'Secret summary',
      status: 'healthy',
      checkedBy: member('admin'),
    }),
  )
  assert.match(read(), /vibeone_resources\{state="healthy"\} 1/)
  assert.match(read(), /vibeone_runner_available\{engine="claude"\} 1/)
  assert.doesNotMatch(read(), /Secret/)
  now += 600_001
  assert.match(read(), /vibeone_resources\{state="stale"\} 1/)
  assert.match(read(), /vibeone_runner_available\{engine="claude"\} 0/)
  resource.name = 'Changed'
  assert.match(read(), /vibeone_resources\{state="unchecked"\} 1/)
})
