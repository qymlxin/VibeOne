import { draft, makePlan, type ConnectionInventory } from '../packages/contracts/connections.ts'
import { templateFor, type Inputs } from '../packages/contracts/catalog.ts'
import { host } from './runtime-fixture.ts'
export const inventory: ConnectionInventory = {
  project: 'ONE',
  revision: 'b'.repeat(64),
  installed: [],
}
const basic = (id: string) => ({
  id,
  environment: 'live',
  owner: 'ops',
  name: id,
  url: 'https://' + id + '.example',
})
export const fields: Record<string, Inputs> = {
  feishu: { appId: 'app1', conversations: 'chat1\nchat2' },
  dingtalk: { appId: 'app2', conversations: 'chat1' },
  wecom: {
    botId: 'aibot_example',
    corpId: 'ww_example',
    groups: 'wr_orders chen',
    directUsers: 'lin',
  },
  intake: {},
  github: { repository: 'demo/orders' },
  gitlab: { projectUrl: 'https://code.example/demo/orders', projectId: '42' },
  jira: { projectId: '1', projectKey: 'SHOP', site: 'https://shop.atlassian.net', label: 'new' },
  bot: { provider: 'ark', model: 'ep-demo' },
  runner: { engines: 'codex,claude', readOnly: 'no', dailyStarts: '10', monthlyStarts: '90' },
  security: { requirePrototype: 'yes', separateReviews: 'yes' },
  quality: {
    source: 'urn:build:order',
    package: 'orders',
    required: 'unit,deploy',
    requireRunnerTree: 'yes',
  },
  alerts: {},
  metrics: {},
  audit: {},
  webhook: {
    id: 'live',
    name: 'Live',
    production: 'yes',
    url: 'https://manager.example/deploy',
    checks: 'api,version',
  },
  manual: { name: 'Stage', id: 'stage', checks: 'probe' },
  runtime: {
    ...basic('version'),
    service: host.name,
    scope: host.scope,
    profile: host.profile,
    engine: host.kind,
    package: host.package,
  },
  kubeobject: {
    ...basic('orders-state'),
    objectKind: 'StatefulSet',
    namespace: 'shop',
    objectName: 'orders-db',
    uid: 'cf379db1-f332-4ba8-b3f6-ad581a25630f',
  },
  kubernetes: { ...basic('cluster'), namespace: 'shop', deployment: 'orders' },
  promotion: { path: 'stage,live' },
  monitor: { id: 'api' },
  dependency: { id: 'api', dependsOn: 'store,redis' },
  http: { ...basic('api'), assertion: 'text', textValue: 'ok' },
  tls: { ...basic('orders-tls'), host: 'orders.example' },
  dns: { ...basic('orders-dns'), host: 'orders.example', expected: '192.0.2.10,192.0.2.11' },
  node: { ...basic('node') },
  search: { ...basic('search') },
  tempo: { ...basic('tempo'), tenant: 'team.one', query: '{ status = error }' },
  prometheus: { ...basic('prometheus'), query: 'up' },
  mysql: {
    id: 'mysql',
    name: 'MySQL',
    environment: 'live',
    owner: 'ops',
    host: 'mysql.example',
    user: 'monitor',
  },
  redis: {
    id: 'redis',
    name: 'Redis',
    environment: 'live',
    owner: 'ops',
    host: 'redis.example',
    user: 'monitor',
  },
  postgres: {
    id: 'store',
    name: 'Orders',
    environment: 'live',
    owner: 'ops',
    host: 'db.example',
    database: 'orders',
    user: 'monitor',
  },
  loki: { ...basic('loki'), query: '{app="orders"} |= "ERROR"' },
  subscription: { id: 'events', name: 'Events', url: 'https://hooks.example/orders' },
}
export const operation = (kind: string, patch: Inputs = {}) =>
  draft(templateFor(kind)!, { ...fields[kind], ...patch })
export const simplePlan = (...kinds: string[]) =>
  makePlan(
    inventory,
    kinds.map((k) => operation(k)),
  )
