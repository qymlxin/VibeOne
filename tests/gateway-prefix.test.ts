import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { resolveHost } from '../apps/deployer/runtime/profile.ts'
import type { GateProfile } from '../packages/contracts/host.ts'
import {
  allowedPaths,
  buildTemplate,
  routeDraft,
  proposedRoutes,
  unwrapTemplate,
  toRouteFile,
  collectPaths,
} from '../packages/contracts/gateway-rules.ts'
import { selectedPrefixes } from '../packages/contracts/gateway-diff.ts'
import { routeFile, runtimeChange, runtimeReading } from '../packages/contracts/runtime.ts'
import { priorDigest, nextDigest } from './runtime-fixture.ts'

const raw = JSON.parse(readFileSync('deploy/examples/runtime/traefik.json', 'utf8'))
const bind = (patch: object = {}) => resolveHost({ ...raw, profile: { ...raw.profile, ...patch } })
const routes = [
  { prefix: '/orders/', traffic: [{ pool: 'blue', weight: 100 }] },
  { prefix: '/orders/admin/', traffic: [{ pool: 'green', weight: 100 }] },
  { prefix: '/orders/internal/', traffic: [{ pool: 'green', weight: 100 }] },
]
const paths = routes.map(({ prefix }, i) => ({
  prefix,
  ...(i !== 1 ? { stripPrefix: true as const } : {}),
  pools: ['blue', 'green'],
}))
const stripped = ['/orders/', '/orders/internal/']
test('prefix removal requires an explicit non-root host policy on one or more paths', () => {
  const original = bind()
  const single = bind({ stripPrefix: true })
  const multiple = bind({ paths })
  assert.deepEqual(allowedPaths(single.profile as GateProfile), [paths[0]])
  assert.deepEqual(allowedPaths(multiple.profile as GateProfile), paths)
  assert.equal(selectedPrefixes(allowedPaths(original.profile as GateProfile)), undefined)
  assert.deepEqual(selectedPrefixes(paths), stripped)
  assert.notEqual(single.spec.runtime.profile, original.spec.runtime.profile)
  assert.notEqual(
    multiple.spec.runtime.profile,
    bind({ paths: paths.map(({ prefix, pools }) => ({ prefix, pools })) }).spec.runtime.profile,
  )
  for (const patch of [
    { stripPrefix: true, prefix: '/' },
    { stripPrefix: false },
    { stripPrefix: 'yes' },
    { stripPrefix: '/orders' },
    { rewrite: '/' },
    { stripPrefix: true, paths },
    { stripPrefix: true, probe: '/a//b' },
    { prefix: '/', paths: [{ prefix: '/', stripPrefix: true, pools: ['blue'] }, paths[2]] },
    ...[
      { stripPrefix: false },
      { stripPrefix: 'always' },
      { header: 'x' },
      { redirect: '/' },
      { regex: '.*' },
      { prefix: '/orders/../' },
      { prefix: '/orders/.*' },
      { prefix: '/orders/%2e/' },
    ].map((p) => ({ paths: [paths[0], { ...paths[2], ...p }] })),
  ])
    assert.throws(() => bind(patch))
  assert.throws(
    () => collectPaths([{ prefix: '/', stripPrefix: true, weights: ['100'] }], ['blue']),
    /根路径不能/,
  )
})

test('portable mode labels are fixed and OCI traffic excludes all policy fields', () => {
  const { spec, profile } = bind({ paths })
  const source = buildTemplate(spec, profile as GateProfile, { routes }, priorDigest)
  assert.deepEqual(unwrapTemplate(source), source)
  assert.deepEqual(selectedPrefixes(source.paths), stripped)
  assert.doesNotMatch(JSON.stringify(source), /127\.0\.0\.1|\/srv|healthz|entryPoint/)
  assert.deepEqual(toRouteFile(source.paths), { routes })
  const draft = routeDraft(source)
  assert.deepEqual(selectedPrefixes(draft.paths), stripped)
  draft.paths[0]!.weights = ['25', '75']
  const proposal = proposedRoutes(source, draft.paths)
  assert.deepEqual(proposal.rows[0]!.traffic, [
    { pool: 'blue', weight: 25 },
    { pool: 'green', weight: 75 },
  ])
  assert.doesNotMatch(JSON.stringify(proposal.file), /strip|rewrite|weight[s]|pools/)
  draft.paths[0]!.stripPrefix = false
  assert.throws(() => proposedRoutes(source, draft.paths), /转发方式/)
  for (const field of [
    { stripPrefix: true },
    { stripPrefixes: stripped },
    { rewrite: '/' },
    { headers: { 'X-Forwarded-Prefix': '/other' } },
  ]) {
    assert.throws(() => routeFile.parse({ routes, ...field }))
    assert.throws(() => routeFile.parse({ traffic: routes[0]!.traffic, ...field }))
    assert.throws(() =>
      routeFile.parse({ routes: [{ ...routes[0], ...field }, ...routes.slice(1)] }),
    )
  }
  assert.throws(() =>
    unwrapTemplate({
      ...source,
      paths: [{ ...source.paths[0], stripPrefix: false }, ...source.paths.slice(1)],
    }),
  )
  assert.throws(() =>
    unwrapTemplate({
      ...source,
      target: { ...source.target, scope: 'shop.example /' },
      paths: [{ ...source.paths[0], prefix: '/' }],
    }),
  )
  const one = bind({ stripPrefix: true })
  const file = { traffic: routes[0]!.traffic }
  const template = buildTemplate(one.spec, one.profile as GateProfile, file, priorDigest)
  assert.deepEqual(selectedPrefixes(template.paths), ['/orders/'])
  assert.deepEqual(proposedRoutes(template, routeDraft(template).paths).file, file)
})
test('the public preview binds the stripped path set to one scope and both versions', () => {
  const current = { digest: priorDigest, routes, stripPrefixes: stripped }
  const candidate = { ...current, digest: nextDigest }
  const reading = { target: bind({ paths }).spec.runtime, healthy: true, current, candidate }
  assert.deepEqual(runtimeReading.parse(reading), reading)
  for (const stripPrefixes of [
    undefined,
    [],
    ['/'],
    ['/missing/'],
    ['/orders/'],
    ['/orders/admin/'],
    ['/orders/', '/orders/'],
    stripped.toReversed(),
  ]) {
    const change = { current, candidate: { ...candidate, stripPrefixes } }
    assert.throws(() => runtimeReading.parse({ ...reading, ...change }))
    assert.throws(() => runtimeChange.parse(change))
  }
  const single = {
    target: bind({ stripPrefix: true }).spec.runtime,
    healthy: true,
    current: { digest: priorDigest, traffic: routes[0]!.traffic, stripPrefixes: ['/orders/'] },
  }
  assert.deepEqual(runtimeReading.parse(single), single)
  for (const stripPrefixes of [['/different/'], ['/orders/', '/orders/admin/'], ['/'], []])
    assert.throws(() =>
      runtimeReading.parse({ ...single, current: { ...single.current, stripPrefixes } }),
    )
  assert.throws(() =>
    runtimeReading.parse({
      ...single,
      target: { ...single.target, kind: 'pm2' },
      current: { digest: priorDigest, stripPrefixes: stripped },
    }),
  )
})
