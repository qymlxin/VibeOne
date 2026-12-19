import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { receiverConfig } from '../packages/contracts/receiver.ts'
import { runtimeKinds } from '../packages/contracts/runtime.ts'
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
      if (driver === 'nginx' || driver === 'traefik')
        assert.deepEqual(result.route, example('runtime/routes/orders'))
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
