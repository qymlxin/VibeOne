import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { assessTraffic } from '../packages/contracts/gateway-reference.ts'
import { resolveHost } from '../apps/deployer/runtime/profile.ts'
import { profileConfig, type GateProfile } from '../packages/contracts/host.ts'
import { runtimeReading, routeFile } from '../packages/contracts/runtime.ts'
import {
  allowedPaths,
  buildTemplate,
  checkTraffic,
  collectPaths,
  proposedRoutes,
  routeDraft,
  sameTraffic,
  scopeFor,
  unwrapTemplate,
} from '../packages/contracts/gateway-rules.ts'

const traefik = JSON.parse(readFileSync('deploy/examples/runtime/traefik.json', 'utf8'))
const paths = [
  { prefix: '/orders/', pools: ['blue', 'green'] },
  { prefix: '/orders/admin/', pools: ['green'] },
]
const raw = { ...traefik, profile: { ...traefik.profile, paths } }
const { profile, spec } = resolveHost(raw)
const gateway = profile as GateProfile
const active = 'sha256:' + 'a'.repeat(64),
  next = 'sha256:' + 'b'.repeat(64)
const a = { prefix: '/orders/', traffic: [{ pool: 'blue', weight: 100 }] }
const b = { prefix: '/orders/admin/', traffic: [{ pool: 'green', weight: 100 }] }
const file = { routes: [a, b] }

test('multi-path profiles pin per-path standby permissions, reject shadowed probes and match complete path boundaries', () => {
  assert.deepEqual(allowedPaths(gateway), paths)
  assert.equal(scopeFor(paths), '/orders/')
  assert.equal(scopeFor([{ prefix: '/orders/a/' }, { prefix: '/orders/b/' }]), '/orders/')
  assert.equal(scopeFor([{ prefix: '/orders/' }, { prefix: '/orders-old/' }]), '/')
  const changed = resolveHost({
    ...raw,
    profile: { ...raw.profile, paths: [paths[0], { ...paths[1], pools: ['blue', 'green'] }] },
  })
  assert.notEqual(changed.spec.runtime.profile, spec.runtime.profile)
  for (const patch of [
    { prefix: '/other/' },
    { paths: [] },
    { paths: [paths[0]] },
    { paths: [paths[0], paths[0]] },
    { paths: [...paths, ...paths, ...paths, ...paths, ...paths] },
    { probe: '/admin/check' },
    { probe: '/admin' },
    { probe: '/admin/' },
    { probe: '/status//ok' },
    ...[
      '/orders/v1.2/',
      '/orders/../',
      '/orders//',
      '/orders',
      '/orders/x?param/',
      '/orders/%61/',
      '/orders/#{x}/',
      '/orders-other/',
      '/orders/set value/',
    ].map((prefix) => ({ paths: [paths[0], { ...paths[1], prefix }] })),
    ...[['blue', 'blue'], ['red'], []].map((pools) => ({
      paths: [paths[0], { ...paths[1], pools }],
    })),
  ])
    assert.throws(() => profileConfig.parse({ ...raw.profile, ...patch }))
})
test('a traffic artifact is complete, strictly structured and cannot route to unapproved peers', () => {
  assert.deepEqual(checkTraffic(paths, { routes: [b, a] }), file.routes)
  for (const v of [
    { traffic: a.traffic },
    { ...file, traffic: a.traffic },
    { ...file, extra: 'x' },
    { routes: [a] },
    { routes: [a, a] },
    { routes: [a, { ...b, prefix: '/orders/unbound/' }] },
    { routes: [a, { ...b, traffic: a.traffic }] },
    { routes: [a, { ...b, host: '127.0.0.1' }] },
    { routes: [a, { ...b, traffic: [{ pool: 'green', weight: 101 }] }] },
  ])
    assert.throws(() => checkTraffic(paths, v))
  assert.deepEqual(checkTraffic([{ prefix: a.prefix, pools: ['blue'] }], { traffic: a.traffic }), [
    a,
  ])
  assert.throws(() => routeFile.parse({ ...file, paths }))
})
test('portable templates constrain browser candidates and exclude local addresses and credentials', () => {
  const template = buildTemplate(spec, gateway, file, active)
  assert.equal(template.digest, active)
  assert.doesNotMatch(
    JSON.stringify(template),
    /127\.0\.0\.1|9101|\/srv|delivery\.example|entryPoint|secrets/,
  )
  assert.deepEqual(unwrapTemplate(template, 'SHOP'), template)
  assert.throws(() => unwrapTemplate(template, 'OTHER'))
  for (const patch of [
    { target: { ...template.target, kind: 'docker' } },
    { target: { ...template.target, scope: 'shop.example /private/' } },
    { paths: [] },
    { digest: 'bad' },
    { credential: 'no' },
    { paths: [{ ...template.paths[0], pools: ['green'] }] },
  ])
    assert.throws(() => unwrapTemplate({ ...template, ...patch }))
  const draft = routeDraft(template)
  assert.deepEqual(draft.aliases, ['blue', 'green'])
  assert.deepEqual(draft.paths[1]!.weights, [null, '100'])
  assert.deepEqual(proposedRoutes(template, draft.paths).file, file)
  draft.paths[0]!.weights = ['30', '70']
  const traffic = proposedRoutes(template, draft.paths)
  assert.deepEqual(traffic.rows[0]!.traffic, [
    { pool: 'blue', weight: 30 },
    { pool: 'green', weight: 70 },
  ])
  assert.ok(sameTraffic(traffic.rows[0]!, { ...a, traffic: traffic.rows[0]!.traffic.toReversed() }))
  assert.ok(!sameTraffic(a, traffic.rows[0]!))
  for (const invalid of [
    ['100', '0'],
    ['0', ''],
    ['0', '1e2'],
    ['0', '99.0'],
    ['0', '0100'],
    ['0', '101'],
    ['50', '49'],
  ]) {
    draft.paths[1]!.weights = invalid
    assert.throws(() => proposedRoutes(template, draft.paths))
  }
  assert.throws(() =>
    collectPaths(
      [
        { prefix: '/', weights: ['100'] },
        { prefix: '/', weights: ['100'] },
      ],
      ['blue'],
    ),
  )
  const single = resolveHost(traefik)
  const legacy = buildTemplate(single.spec, single.profile as GateProfile, { traffic: a.traffic })
  assert.deepEqual(proposedRoutes(legacy, routeDraft(legacy).paths).file, { traffic: a.traffic })
})
test('runtime readings require the same path set, boundary and version kind', () => {
  const current = { ...file, digest: active },
    candidate = { ...file, digest: next }
  const reading = { target: spec.runtime, current, candidate, healthy: true }
  assert.deepEqual(runtimeReading.parse(reading), reading)
  for (const patch of [
    { candidate: { digest: next, traffic: a.traffic } },
    { candidate: { ...candidate, routes: [a, { ...b, prefix: '/orders/other/' }] } },
    { current: { ...current, traffic: a.traffic } },
    { target: { ...spec.runtime, scope: 'shop.example /else/' } },
    { target: { ...spec.runtime, kind: 'pm2' } },
  ])
    assert.throws(() => runtimeReading.parse({ ...reading, ...patch }))
})
test('largest legal preview fits the receiver status byte budget', () => {
  const rows = Array.from({ length: 8 }, (_, n) => ({
    prefix: '/' + String(n).repeat(88) + '/',
    traffic: Array.from({ length: 8 }, (_, i) => ({
      pool: 'p' + String(i).repeat(62),
      weight: i < 4 ? 12 : 13,
    })),
  }))
  const target = {
    ...spec.runtime,
    name: 'o'.repeat(63),
    scope: 'a'.repeat(253) + ' /',
    package: 'a'.repeat(80),
  }
  const value = runtimeReading.parse({
    target,
    current: { digest: active, routes: rows, stripPrefixes: rows.map((r) => r.prefix) },
    candidate: { digest: next, routes: rows, stripPrefixes: rows.map((r) => r.prefix) },
    healthy: true,
  })
  assert.ok(Buffer.byteLength(JSON.stringify(value)) <= 16384)
})

test('template lint distinguishes unknown, expired and matching samples while blocking known drift', () => {
  const source = buildTemplate(spec, gateway, file, active)
  const environments = [
    { id: source.environment, runtime: source.target, runtimeResource: 'gateway' },
  ]
  const now = Date.now(),
    time = new Date(now).toISOString()
  const latest = {
    id: 'sample',
    createdAt: time,
    updatedAt: time,
    startedAt: time,
    version: 1,
    latencyMs: 3,
    status: 'healthy' as const,
    resource: 'gateway',
    summary: 'ready',
    checkedBy: { id: 'ops', name: 'Ops' },
    resourceRevision: 'v',
    runtime: { profile: source.target.profile, current: { digest: active, ...file } },
  }
  const resources = [{ id: 'gateway', latest }]
  assert.match(assessTraffic(source, [], [], now).message, /尚未登记/)
  assert.equal(
    assessTraffic(source, [{ ...environments[0]!, runtime: undefined }], resources, now).blocked,
    true,
  )
  assert.match(assessTraffic(source, environments, [], now).message, /暂无/)
  assert.match(assessTraffic(source, environments, resources, now + 600001).message, /超过十分钟/)
  assert.match(assessTraffic(source, environments, resources, now).message, /近期检查一致/)
  assert.equal(
    assessTraffic({ ...source, digest: next }, environments, resources, now).blocked,
    true,
  )
  assert.equal(
    assessTraffic({ ...source, digest: undefined }, environments, resources, now).blocked,
    true,
  )
  const modified = structuredClone(source)
  modified.paths[0]!.stripPrefix = true
  assert.match(assessTraffic(modified, environments, resources, now).message, /转发方式/)
  const refreshed = [
    {
      id: 'gateway',
      latest: {
        ...latest,
        runtime: {
          ...latest.runtime,
          current: { ...latest.runtime.current, stripPrefixes: [modified.paths[0]!.prefix] },
        },
      },
    },
  ]
  assert.equal(assessTraffic(modified, environments, refreshed, now).blocked, false)
  assert.equal(assessTraffic(source, environments, refreshed, now).blocked, true)
  const changed = structuredClone(source)
  changed.paths[0]!.traffic[0]!.pool = 'green'
  assert.equal(assessTraffic(changed, environments, resources, now).blocked, true)
})
