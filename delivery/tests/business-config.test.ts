import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fromFile, initialize } from '../apps/server/instance.ts'
import { resourceRevision } from '../apps/server/probes.ts'
import { Store } from '../apps/server/store.ts'
import { businessIssue } from '../apps/server/config.ts'
import { compileConnections, connectionInventory } from '../apps/server/connections.ts'
import { templateFor, type Inputs } from '../packages/contracts/catalog.ts'
import {
  businessFromPlan,
  draft,
  makePlan,
  normalizePlan,
} from '../packages/contracts/connections.ts'
import { activateChanges, planChanges } from '../scripts/connection-changes.ts'
import { fixture } from './fixtures.ts'
import { operation } from './connections-fixture.ts'

const webhook = {
  id: 'live',
  name: 'Production',
  production: true,
  delivery: 'webhook',
  url: 'https://ops.example/deploy',
  signingKey: 'DEPLOY_KEY',
  receiptKey: 'RECEIPT_KEY',
  checks: ['api'],
}
const connectivity = {
  id: 'api',
  name: 'Orders',
  environment: 'live',
  owner: 'Ops',
  url: 'https://shop.example/ready',
}
const http = templateFor('http')!
const json = {
  ...connectivity,
  assertion: 'json',
  pointer: '/data/ready',
  valueType: 'boolean',
  jsonValue: 'true',
}
test('HTTP imports distinguish old plans, hidden fields and exact typed assertions', (t) => {
  const { project } = fixture(t)
  const inventory = connectionInventory(project)
  const legacy = draft(http, connectivity)
  assert.deepEqual(legacy.values, { ...connectivity, auth: 'no' })
  const original = makePlan(inventory, [legacy])
  assert.deepEqual(normalizePlan(original), original)
  assert.equal(businessFromPlan(legacy.values), undefined)
  for (const [valueType, jsonValue, expected] of [
    ['string', 'UP', 'UP'],
    ['boolean', 'false', false],
    ['integer', '0', 0],
    ['integer', '-2147483648', -2147483648],
  ] as const) {
    const entry = draft(http, { ...json, valueType, jsonValue, textValue: 'hidden' })
    assert.equal(entry.values.textValue, undefined)
    assert.deepEqual(businessFromPlan(entry.values), {
      kind: 'json',
      pointer: json.pointer,
      expected,
    })
    const invalid = makePlan(inventory, [entry])
    invalid.changes[0]!.values.textValue = 'hidden'
    assert.throws(() => normalizePlan(invalid), /隐藏字段/)
  }
  for (const bad of [
    { assertion: 'status' },
    { pointer: '../status' },
    { jsonValue: 'yes' },
    { valueType: 'integer', jsonValue: '01' },
    { valueType: 'integer', jsonValue: '2147483648' },
    { valueType: 'integer', jsonValue: '1e1' },
    { assertion: 'text', textValue: '*' },
  ] as Inputs[])
    assert.throws(() => draft(http, { ...json, ...bad }))
})
test('production and managed targets cannot substitute connectivity, infrastructure or a controller endpoint', (t) => {
  const { project } = fixture(t)
  const inventory = connectionInventory(project)
  const check = (...items: ReturnType<typeof operation>[]) =>
    compileConnections(project, makePlan(inventory, items)).review.issues.join(' ')
  const prod = operation('webhook', { checks: 'api' })
  assert.match(check(prod, draft(http, connectivity)), /独立业务检查/)
  assert.match(check(prod, draft(http, { ...json, url: prod.values.url! + '/' })), /独立业务检查/)
  assert.match(check(prod, draft(http, { ...json, environment: 'stage' })), /独立业务检查/)
  assert.match(
    check(operation('webhook', { checks: 'node' }), operation('node'), draft(http, json)),
    /独立业务检查/,
  )
  assert.equal(check(prod, draft(http, json)), '')
  for (const name of [
    'node',
    'postgres',
    'redis',
    'mysql',
    'loki',
    'tempo',
    'search',
    'kubernetes',
    'dns',
    'tls',
    'kubeobject',
  ]) {
    const resource = operation(name)
    const env = operation('webhook', { production: 'no', checks: 'version,' + resource.values.id })
    assert.match(
      check(env, operation('quality'), operation('runtime'), resource),
      /独立业务检查/,
      name,
    )
  }
  const dev = operation('webhook', { production: 'no', checks: 'version,api' })
  assert.equal(
    check(dev, operation('quality'), operation('runtime'), draft(http, connectivity)),
    '',
  )
  const runtime = operation('runtime', { url: 'https://ops.example/status' })
  assert.match(
    check(
      dev,
      operation('quality'),
      runtime,
      draft(http, { ...json, url: 'https://ops.example/status/' }),
    ),
    /独立业务检查/,
  )
})
test('a legacy project can change unrelated settings and upgrade a checked resource in place', (t) => {
  const { project } = fixture(t, {
    environments: [webhook],
    resources: [{ type: 'http', ...connectivity }],
  })
  const inventory = connectionInventory(project)
  assert.match(businessIssue(project, project.environments[0]!)!, /独立业务检查/)
  assert.match(inventory.installed.find((i) => i.kind === 'http')!.label, /仅检查 HTTP 连通性/)
  const unrelated = compileConnections(project, makePlan(inventory, [operation('feishu')]))
  assert.deepEqual(unrelated.review.issues, [])
  const existing = inventory.installed.find((i) => i.kind === 'http')!
  const invalid = compileConnections(
    project,
    makePlan(inventory, [draft(http, connectivity, existing)]),
  )
  assert.match(invalid.review.issues.join(' '), /独立业务检查/)
  const { review, updated } = compileConnections(
    project,
    makePlan(inventory, [draft(http, json, existing)]),
  )
  assert.deepEqual(review.issues, [])
  assert.equal(businessIssue(updated, updated.environments[0]!), undefined)
  assert.match(
    connectionInventory(updated).installed.find((i) => i.kind === 'http')!.label,
    /JSON 字段匹配/,
  )
  assert.doesNotMatch(JSON.stringify(connectionInventory(updated)), /\/data\/ready|shop\.example/)
})
test('offline review pins the selected rule while hiding its pointer and expected value', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vo-gateways-business-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'instance')
  const paths = initialize({ directory: dir, project: 'ONE', name: 'Orders', owner: 'Owner' })
  const file = join(root, 'plan.json')
  const request = { from: file }
  const active = () => fromFile(paths.config, paths.secrets).projects[0]!
  const plan = makePlan(connectionInventory(active()), [
    operation('webhook', { checks: 'api' }),
    draft(http, json),
  ])
  writeFileSync(file, JSON.stringify(plan))
  const first = planChanges(dir, request)
  assert.deepEqual(first.issues, [])
  assert.match(JSON.stringify(first.policies), /ruleDigest/)
  assert.doesNotMatch(JSON.stringify(first), /\/data\/ready|jsonValue/)
  plan.changes[1]!.values.jsonValue = 'false'
  writeFileSync(file, JSON.stringify(plan))
  assert.throws(() => activateChanges(dir, request, first.approval), /mismatch/)
  const second = planChanges(dir, request)
  assert.notEqual(first.approval, second.approval)
  activateChanges(dir, request, second.approval)
  const current = active()
  const resource = current.resources.find((r) => r.type === 'http')
  assert.ok(resource && JSON.stringify(second.policies).includes(resourceRevision(resource)))
  assert.deepEqual(resource?.acceptance, { kind: 'json', pointer: json.pointer, expected: false })
  assert.equal(businessIssue(current, current.environments[0]!), undefined)
  const config = JSON.parse(readFileSync(paths.config, 'utf8'))
  delete config.projects[0].resources[0].acceptance
  writeFileSync(paths.config, JSON.stringify(config))
  const legacy = active()
  assert.match(businessIssue(legacy, legacy.environments[0]!)!, /独立业务检查/)
  const inventory = connectionInventory(legacy)
  const replacement = draft(
    http,
    { ...connectivity, assertion: 'text', textValue: 'ready' },
    inventory.installed.find((i) => i.kind === 'http')!,
  )
  writeFileSync(file, JSON.stringify(makePlan(inventory, [replacement])))
  const next = planChanges(dir, request)
  assert.deepEqual(next.issues, [])
  activateChanges(dir, request, next.approval)
  assert.equal(businessIssue(active(), active().environments[0]!), undefined)
})

test('offline changes allow a new candidate while protecting the original checks and any approved supplement', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vo-gateways-extra-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'instance')
  const paths = initialize({ directory: dir, project: 'ONE', name: 'Orders', owner: 'Owner' })
  const file = join(root, 'plan.json')
  const request = { from: file }
  const active = () => fromFile(paths.config, paths.secrets).projects[0]!
  const write = (...rows: ReturnType<typeof operation>[]) =>
    writeFileSync(file, JSON.stringify(makePlan(connectionInventory(active()), rows)))
  write(operation('webhook', { checks: 'api' }), draft(http, json))
  activateChanges(dir, request, planChanges(dir, request).approval)
  const config = JSON.parse(readFileSync(paths.config, 'utf8'))
  delete config.projects[0].resources[0].acceptance
  writeFileSync(paths.config, JSON.stringify(config))
  const db = join(paths.data, 'delivery.sqlite')
  function save(approved = false) {
    const store = new Store(db)
    try {
      const release = {
        state: 'observing',
        environment: 'live',
        checks: ['api'],
        supplement: approved ? { resource: 'extra' } : undefined,
      }
      store.db
        .prepare(
          "INSERT OR REPLACE INTO records(project,kind,id,version,updated,body) VALUES('ONE','requirement','ONE-11',1,'2026',?)",
        )
        .run(JSON.stringify({ stage: 'observation', releases: [release] }))
    } finally {
      store.close()
    }
  }
  save()
  write(
    draft(
      http,
      json,
      connectionInventory(active()).installed.find((i) => i.key === 'resource/api')!,
    ),
  )
  assert.match(planChanges(dir, request).issues.join(' '), /Resolve release ONE-11/)
  write(draft(http, { ...json, id: 'extra' }))
  const add = planChanges(dir, request)
  assert.deepEqual(add.issues, [])
  const installed = activateChanges(dir, request, add.approval)
  save(true)
  write(
    draft(
      http,
      { ...json, id: 'extra', jsonValue: 'false' },
      connectionInventory(active()).installed.find((i) => i.key === 'resource/extra')!,
    ),
  )
  assert.match(planChanges(dir, request).issues.join(' '), /Resolve release ONE-11/)
  assert.match(
    planChanges(dir, { revision: installed.history }).issues.join(' '),
    /Resolve release ONE-11/,
  )
})
