import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { receiverConfig } from '../packages/contracts/receiver.ts'
import { isGateway, runtimeKinds } from '../packages/contracts/runtime.ts'
import { hostConfig } from '../packages/contracts/host.ts'
import { makePlan } from '../packages/contracts/connections.ts'
import {
  prepareReceiver,
  type Driver,
  type ReceiverInput,
} from '../packages/contracts/receiver-plan.ts'
import { resolveHost } from '../apps/deployer/runtime/profile.ts'
import { compileConnections } from '../apps/server/connections.ts'
import { boundRuntime, boundImage, type Project } from '../apps/server/config.ts'
const example = (name: string) =>
  JSON.parse(readFileSync('deploy/examples/' + name + '.json', 'utf8'))
const clean: Project = {
  id: 'SHOP',
  name: 'Shop',
  members: [],
  requirePrototype: true,
  separateReviews: true,
  resources: [],
  subscriptions: [],
  environments: [],
}
const inventory = { project: 'SHOP', revision: 'new', installed: [] }
function load(driver: Driver): ReceiverInput {
  const info = example(driver === 'kubernetes' ? 'deployer/config' : 'runtime/' + driver)
  const value = info.profile ?? info.image
  const text: Record<string, string> = {}
  for (const [k, v] of Object.entries(value)) if (typeof v !== 'object') text[k] = String(v)
  return {
    project: 'SHOP',
    driver,
    values: {
      ...text,
      user: '65532:65532',
      cpus: '1',
      memoryMB: '512',
      title: 'Canary',
      owner: 'Ops',
      environment: info.environment,
      composeProject: value.project,
      kubernetes: info.kubernetes,
      workspace: info.workspace,
      package: info.package ?? value.package,
      receiverPort: String(info.port),
      rollout: String(info.rolloutSeconds),
      health: 'https://shop.example/ready',
      endpoint: 'https://ops.example',
      ci: 'yes',
      required: 'unit, integration',
      source: 'urn:build:orders',
    },
    pools: (value.pools ?? []).map(
      (p: { pool: string; host: string; port: number }, i: number) => ({
        ...p,
        port: String(p.port),
        weight: i ? '25' : '75',
      }),
    ),
  }
}
test('generated receiver files match every documented destination and produce a coherent isolated project', async () => {
  for (const driver of [...runtimeKinds, 'kubernetes'] as const) {
    const input = load(driver)
    const result = await prepareReceiver(input)
    const plan = makePlan(inventory, result.entries)
    assert.doesNotMatch(JSON.stringify(plan), /\/srv\/|127\.0\.0\.1|compose\.yaml|9101/)
    const { updated, review } = compileConnections(clean, plan)
    assert.deepEqual(review.issues, [], driver)
    assert.deepEqual(updated.environments[0]?.checks, [
      input.values.environment + '-deploy',
      input.values.environment + '-ready',
    ])
    const env = input.values.environment!
    if (driver === 'kubernetes') {
      const actual = receiverConfig.parse(example('deployer/config'))
      assert.deepEqual(result.config, actual)
      assert.deepEqual(boundImage(updated, env), actual.image)
      const changed = structuredClone(plan)
      changed.changes.find((o) => o.kind === 'quality')!.values.package = 'other-package'
      assert.ok(compileConnections(clean, changed).review.issues.length > 0)
    } else {
      const reference = hostConfig.parse(example('runtime/' + driver))
      assert.deepEqual(result.config, reference)
      const expected = resolveHost(reference)
      assert.equal(result.identity, expected.spec.runtime.profile)
      assert.deepEqual(boundRuntime(updated, env)?.target, expected.spec.runtime)
      if (isGateway(driver)) assert.deepEqual(result.route, example('runtime/routes/orders'))
      else assert.equal(result.route, undefined)
    }
  }
})
test('receiver planner rejects incomplete or unsafe profiles before emitting any entries', async () => {
  const nginx = load('nginx')
  for (const patch of [
    { port: '4321' },
    { endpoint: 'https://bad:secret@shop.example' },
    { environment: 'a'.repeat(57) },
    { health: 'https://ops.example/status' },
    { config: '/srv/../secrets' },
    { home: '/srv//shop' },
    { prefix: '/wrong' },
    { port: '-400' },
    { file: nginx.values.config! },
  ] as Record<string, string>[]) {
    await assert.rejects(prepareReceiver({ ...nginx, values: { ...nginx.values, ...patch } }))
  }
  await assert.rejects(prepareReceiver(nginx, 'something-else'), /包名/)
  for (const weight of ['100', '-1', '25.1', 'bad', '0x19']) {
    const changed = load('traefik')
    changed.pools[1]!.weight = weight
    await assert.rejects(prepareReceiver(changed), /权重/)
  }
  const dormant = load('nginx')
  dormant.pools[0]!.weight = '100'
  dormant.pools[1]!.weight = '0'
  dormant.values.ci = 'no'
  const standby = await prepareReceiver(dormant, 'orders')
  assert.deepEqual(standby.route?.traffic, [{ pool: 'blue', weight: 100 }])
  assert.equal(standby.entries.length, 3)
  dormant.pools[1]!.port = dormant.pools[0]!.port
  await assert.rejects(prepareReceiver(dormant), /上游/)
})

test('gateway setup separates per-path permissions, weights, and private endpoints', async () => {
  for (const driver of ['nginx', 'traefik', 'caddy', 'haproxy'] as const) {
    const req = load(driver)
    req.paths = [
      { prefix: '/orders/', weights: ['100', '0'] },
      { prefix: '/orders/admin/', weights: [null, '100'] },
      { prefix: '/billing/', weights: ['50', '50'] },
    ]
    const base = await prepareReceiver(req)
    const { profile, spec } = resolveHost(base.config)
    if (!('pools' in profile)) throw Error()
    assert.equal(spec.runtime.profile, base.identity)
    assert.equal(spec.runtime.scope, profile.host + ' /')
    assert.deepEqual(
      profile.paths?.map((p) => p.pools),
      [['blue', 'green'], ['green'], ['blue', 'green']],
    )
    assert.deepEqual(
      base.template?.paths.map((p) => p.pools),
      profile.paths?.map((p) => p.pools),
    )
    assert.deepEqual(base.route?.routes?.[0]?.traffic, [{ pool: 'blue', weight: 100 }])
    assert.doesNotMatch(
      JSON.stringify([base.template, base.route, base.entries]),
      /127\.0\.0\.1|\/srv|9101|9102/,
    )
    const plan = makePlan(inventory, base.entries)
    const { updated, review } = compileConnections(clean, plan)
    assert.deepEqual(review.issues, [])
    assert.deepEqual(boundRuntime(updated, req.values.environment!)?.target, spec.runtime)
    assert.doesNotMatch(JSON.stringify(plan), /billing|admin|blue|green/)
    req.paths[0]!.weights = ['25', '75']
    const adjusted = await prepareReceiver(req)
    assert.equal(adjusted.identity, base.identity)
    assert.notDeepEqual(adjusted.route, base.route)
    req.paths[1]!.weights = ['0', '100']
    assert.notEqual((await prepareReceiver(req)).identity, base.identity)
    req.values.probe = '/admin'
    await assert.rejects(prepareReceiver(req), /路径授权/)
  }
})

test('production receivers require an exact independent response rule for every driver', async () => {
  for (const driver of [...runtimeKinds, 'kubernetes'] as const) {
    const input = load(driver)
    input.values.production = 'yes'
    await assert.rejects(prepareReceiver(input), /生产业务验收/)
    input.values.assertion = 'json'
    input.values.pointer = '/data/ready'
    input.values.valueType = 'boolean'
    input.values.jsonValue = 'true'
    input.values.textValue = 'hidden'
    const prepared = await prepareReceiver(input)
    const { review, updated } = compileConnections(clean, makePlan(inventory, prepared.entries))
    assert.deepEqual(review.issues, [], driver)
    const health = updated.resources.find((r) => r.type === 'http')
    assert.deepEqual(health?.acceptance, { kind: 'json', pointer: '/data/ready', expected: true })
    assert.doesNotMatch(JSON.stringify(prepared.entries), /hidden/)
    assert.doesNotMatch(JSON.stringify(prepared.config), /\/data\/ready|jsonValue|hidden|assertion/)
    input.values.health = 'https://ops.example/status/'
    await assert.rejects(prepareReceiver(input), /独立/)
  }
})

test('gateway wizard assigns forwarding only to fixed single or per-path policies', async () => {
  for (const engine of ['nginx', 'traefik', 'caddy', 'haproxy'] as const) {
    const req = load(engine)
    req.values.prefix = '/orders/'
    const legacy = await prepareReceiver(req)
    req.values.stripPrefix = 'no'
    assert.deepEqual(await prepareReceiver(req), legacy)
    req.values.stripPrefix = 'yes'
    const enabled = await prepareReceiver(req)
    assert.notEqual(enabled.identity, legacy.identity)
    assert.deepEqual(enabled.route, legacy.route)
    assert.equal(enabled.template?.paths[0]?.stripPrefix, true)
    const { profile, spec } = resolveHost(enabled.config)
    assert.ok('pools' in profile)
    assert.equal(profile.stripPrefix, true)
    assert.equal(spec.runtime.profile, enabled.identity)
    assert.doesNotMatch(JSON.stringify(enabled.entries), /stripPrefix|127\.0\.0\.1|healthz/)
    req.values.prefix = '/'
    await assert.rejects(prepareReceiver(req), /根路径不能/)
    req.paths = [
      { prefix: '/orders/', stripPrefix: true, weights: ['100', '0'] },
      { prefix: '/orders/admin/', weights: [null, '100'] },
      { prefix: '/billing/', stripPrefix: true, weights: ['50', '50'] },
    ]
    await assert.rejects(prepareReceiver(req), /单路径网关/)
    req.values.stripPrefix = 'no'
    const mixed = await prepareReceiver(req)
    assert.deepEqual(
      mixed.template?.paths.map((p) => p.stripPrefix),
      [true, undefined, true],
    )
    assert.doesNotMatch(JSON.stringify(mixed.route), /stripPrefix|healthz|127\.0\.0\.1/)
    const target = resolveHost(mixed.config)
    assert.ok('pools' in target.profile)
    assert.equal(target.profile.stripPrefix, undefined)
    assert.deepEqual(
      target.profile.paths?.map((p) => p.stripPrefix),
      [true, undefined, true],
    )
    const plan = makePlan(inventory, mixed.entries)
    const { updated, review } = compileConnections(clean, plan)
    assert.deepEqual(review.issues, [])
    assert.deepEqual(boundRuntime(updated, req.values.environment!)?.target, target.spec.runtime)
    assert.doesNotMatch(JSON.stringify(plan), /stripPrefix|billing|admin|127\.0\.0\.1/)
    req.paths[2]!.stripPrefix = false
    const updatedMode = await prepareReceiver(req)
    assert.notEqual(mixed.identity, updatedMode.identity)
    assert.deepEqual(mixed.route, updatedMode.route)
    req.paths[2]!.stripPrefix = true
    req.paths[2]!.prefix = '/'
    await assert.rejects(prepareReceiver(req), /根路径不能/)
    req.values.stripPrefix = '/private/'
    await assert.rejects(prepareReceiver(req), /转发方式/)
  }
  const docker = load('docker')
  docker.values.stripPrefix = 'yes'
  await assert.rejects(prepareReceiver(docker), /单路径网关/)
})
