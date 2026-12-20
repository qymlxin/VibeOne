import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { initialize, fromFile } from '../apps/server/instance.ts'
import { planChanges, activateChanges } from '../scripts/connection-changes.ts'
import { loadConfig } from '../apps/server/config.ts'
import { compileConnections, connectionInventory } from '../apps/server/connections.ts'
import { resourceRevision } from '../apps/server/probes.ts'
import { makePlan, normalizePlan, restorePlan } from '../packages/contracts/connections.ts'
import { operation, simplePlan } from './connections-fixture.ts'
import { fixture, settings, testKey } from './fixtures.ts'

const base = { name: 'Gateway', environment: 'stage', owner: 'Operations', host: 'orders.example' }
const tls = { ...base, id: 'cert', type: 'tls' }
const dns = {
  ...base,
  id: 'records',
  type: 'dns',
  record: 'A',
  expected: ['192.0.2.1', '192.0.2.2'],
}
function projectWith(...resources: unknown[]) {
  const data = settings()
  const project = data.projects[0]!
  Object.assign(project, {
    resources,
    environments: [{ ...project.environments[0], checks: ['cert', 'records'] }],
  })
  return loadConfig(data, testKey).projects[0]!
}
test('TLS and DNS configuration has no paths, credentials, ports, alternate identities or resolver knobs', () => {
  const project = projectWith(
    { ...tls, host: 'Orders.EXAMPLE.' },
    { ...dns, expected: [...dns.expected].reverse() },
  )
  assert.deepEqual(project.resources, [{ ...tls, minDays: 30 }, dns])
  const canonical = projectWith(tls, dns)
  assert.deepEqual(
    project.resources.map(resourceRevision),
    canonical.resources.map(resourceRevision),
  )
  for (const patch of [
    { host: '127.0.0.1' },
    { host: 'one.example, two.example' },
    { host: '*.example' },
    { host: 'https://orders.example' },
    { host: 'orders.example:443' },
    { host: 'edge' },
    { environment: 'live' },
    { url: 'https://orders.example/' },
    { port: 443 },
    { command: 'check' },
    { bearer: 'TOKEN' },
    { servername: 'other.example' },
    { ca: 'local' },
    { rejectUnauthorized: false },
    { servers: ['resolver.example'] },
    { timeout: 20 },
  ]) {
    assert.throws(() => projectWith({ ...tls, ...patch }, dns), JSON.stringify(patch))
    assert.throws(() => projectWith(tls, { ...dns, ...patch }), JSON.stringify(patch))
  }
  for (const patch of [
    { record: 'ANY' },
    { record: 'AAAA' },
    { expected: ['192.0.2.1', '192.0.2.1'] },
    { expected: [] },
    { record: 'CNAME', expected: ['orders.example.'] },
  ]) {
    assert.throws(() => projectWith(tls, { ...dns, ...patch }))
  }
  assert.throws(() => projectWith({ ...tls, minDays: 0 }, dns))
  assert.notEqual(
    resourceRevision(projectWith({ ...tls, minDays: 7 }, dns).resources[0]!),
    resourceRevision(project.resources[0]!),
  )
  assert.notEqual(
    resourceRevision(projectWith(tls, { ...dns, expected: ['192.0.2.8'] }).resources[1]!),
    resourceRevision(project.resources[1]!),
  )
})

test('the browser plan canonicalizes answers and rejects hidden connector fields and invalid record sets', () => {
  assert.equal(operation('tls', { host: 'ORDERS.example.' }).values.host, 'orders.example')
  assert.equal(
    operation('dns', { record: 'AAAA', expected: '2001:db8::2, 2001:0DB8::1' }).values.expected,
    '2001:db8::1\n2001:db8::2',
  )
  assert.equal(
    operation('dns', { record: 'CNAME', expected: 'Edge.Example.' }).values.expected,
    'edge.example',
  )
  for (const kind of ['tls', 'dns']) {
    for (const host of ['localhost', '127.0.0.1', 'edge.test:443', '*.example'])
      assert.throws(() => operation(kind, { host }), /已授权域名/)
    const plan = simplePlan(kind),
      entry = plan.changes[0]!
    for (const field of ['port', 'servers', 'auth', 'ca', 'url', 'command', 'rejectUnauthorized']) {
      assert.throws(() =>
        normalizePlan({
          ...plan,
          changes: [{ ...entry, values: { ...entry.values, [field]: 'custom' } }],
        }),
      )
    }
  }
  for (const minDays of ['0', '366', '1.5'])
    assert.throws(() => operation('tls', { minDays }), /天数/)
  for (const expected of ['192.0.2.4', 'a.example,b.example', 'ORDERS.EXAMPLE.'])
    assert.throws(() => operation('dns', { record: 'CNAME', expected }), /记录值/)
  assert.throws(
    () => operation('dns', { record: 'AAAA', expected: '2001:db8::1,2001:0DB8::1' }),
    /记录值/,
  )
})

test('domain checks only supplement the independent health signal required by a runtime', (t) => {
  const { project } = fixture(t)
  const inv = connectionInventory(project)
  const build = (checks: string) =>
    compileConnections(
      project,
      makePlan(inv, [
        operation('quality'),
        operation('runtime'),
        operation('webhook', { checks }),
        operation('http'),
        operation('tls'),
        operation('dns'),
        operation('monitor', { id: 'orders-tls' }),
        operation('monitor', { id: 'orders-dns' }),
      ]),
    )
  for (const checks of [
    'version,orders-tls',
    'version,orders-dns',
    'version,orders-dns,orders-tls',
  ]) {
    assert.match(build(checks).review.issues.join(' '), /独立业务检查/)
  }
  const preview = build('version,api,orders-dns,orders-tls')
  assert.deepEqual(preview.review.issues, [])
  assert.equal(preview.updated.monitors?.length, 2)
  assert.doesNotMatch(JSON.stringify(preview.review.credentials), /TLS|DNS/)
  assert.throws(
    () => fixture(t, build('version,orders-dns,orders-tls').updated),
    /independent check/,
  )
})

test('the EDGE example imports, activates with no new secret and rolls back entirely offline', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vo-gateways-domain-example-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const directory = join(root, 'instance')
  const paths = initialize({ project: 'EDGE', name: 'Demo', owner: 'Owner', directory })
  const project = () => fromFile(paths.config, paths.secrets).projects[0]!
  const request = {
    from: fileURLToPath(
      new URL('../deploy/examples/domain-health.connections.json', import.meta.url),
    ),
  }
  const changes = restorePlan(connectionInventory(project()), readFileSync(request.from, 'utf8'))
  assert.equal(changes.length, 7)
  const preview = planChanges(directory, request)
  assert.deepEqual(preview.issues, [])
  assert.deepEqual(preview.credentials, [])
  const applied = activateChanges(directory, request, preview.approval)
  assert.deepEqual(
    project().resources.map((r) => r.type),
    ['http', 'tls', 'dns'],
  )
  assert.deepEqual(project().environments[0]?.checks, ['orders-ready', 'orders-tls', 'orders-dns'])
  assert.deepEqual(
    project().monitors?.map((r) => r.interval),
    [3600, 300],
  )
  assert.deepEqual(project().dependencies, [
    { id: 'orders-ready', dependsOn: ['orders-tls', 'orders-dns'] },
  ])
  const previous = { revision: applied.history }
  activateChanges(directory, previous, planChanges(directory, previous).approval)
  assert.deepEqual(project().resources, [])
  assert.deepEqual(project().environments, [])
})
