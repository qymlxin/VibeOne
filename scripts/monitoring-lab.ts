// Optional integration exercise. No customer configuration, SDK calls or remote listeners.
import assert from 'node:assert/strict'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { loadConfig } from '../apps/server/config.ts'
import { createServer as workspace } from '../apps/server/server.ts'
import { Store } from '../apps/server/store.ts'

const host = '127.0.0.1'
const scratch = mkdtempSync(join(tmpdir(), 'vibeone-monitor-'))
const env = { PATH: process.env.PATH, HOME: scratch, LANG: 'C' }
const children: ChildProcess[] = []
const store = new Store(':memory:')
const apiKey = randomBytes(32).toString('hex')
const alertKey = randomBytes(32).toString('hex')
const scrapeKey = randomBytes(32).toString('hex')
const services = new Set<Server>()
let healthy = false
let app: Awaited<ReturnType<typeof workspace>> | undefined
let interrupted = false
function interrupt() {
  interrupted = true
}
process.once('SIGINT', interrupt)
process.once('SIGTERM', interrupt)
function save(name: string, data: string) {
  writeFileSync(join(scratch, name), data, { mode: 0o600, flag: 'wx' })
}
function template(name: string) {
  return readFileSync(new URL('../deploy/examples/monitoring/' + name, import.meta.url), 'utf8')
}
async function reserve(server = createServer()) {
  services.add(server)
  server.listen(0, host)
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return {
    socket: host + ':' + address.port,
    port: address.port,
    release: async () => {
      server.close()
      server.closeAllConnections()
      await once(server, 'close')
      services.delete(server)
    },
  }
}
async function launch(name: string, args: string[]) {
  const child = spawn(name, [...args, '--log.level=error'], {
    env,
    cwd: scratch,
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  children.push(child)
  await once(child, 'spawn')
}
async function until(label: string, probe: () => Promise<boolean> | boolean) {
  const end = Date.now() + 45_000
  while (Date.now() < end) {
    if (interrupted || children.some((c) => c.exitCode !== null || c.signalCode !== null))
      throw Error('Monitoring lab interrupted or process exited')
    if (await probe()) return
    await delay(250)
  }
  throw Error('Timed out waiting for ' + label)
}
async function stop(child: ChildProcess) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
  const done = once(child, 'exit')
  child.kill('SIGTERM')
  const timer = setTimeout(() => child.kill('SIGKILL'), 5000)
  try {
    await done
  } finally {
    clearTimeout(timer)
  }
}
try {
  console.info(
    'Local monitoring exercise · isolated loopback endpoints and a simulated order service',
  )
  const orders = await reserve(
    createServer((_req, res) => {
      res
        .writeHead(healthy ? 200 : 503, { 'Content-Type': 'text/plain; version=0.0.4' })
        .end(healthy ? 'order_sample 1\n' : '')
    }),
  )
  const dashboard = await reserve(),
    alerts = await reserve(),
    prom = await reserve()
  const origin = 'http://' + dashboard.socket
  const config = loadConfig(
    {
      users: [{ id: 'probe', key: 'MEMBER_KEY' }],
      projects: [
        {
          id: 'SHOP',
          name: 'Monitoring lab',
          members: [{ id: 'probe', name: 'Lab admin', roles: ['admin'] }],
          alertKey: 'SHOP_ALERTS',
          metricsKey: 'SHOP_METRICS',
          resources: [
            {
              id: 'api',
              type: 'http',
              environment: 'live',
              name: 'Service',
              owner: 'Operations',
              url: 'http://' + orders.socket,
            },
            {
              id: 'availability',
              type: 'prometheus',
              environment: 'live',
              name: 'Availability',
              owner: 'Operations',
              url: 'http://' + prom.socket,
              query: 'min(up{job="orders"})',
              operator: 'gte',
              threshold: 1,
            },
          ],
        },
      ],
    },
    (key) => ({ MEMBER_KEY: apiKey, SHOP_ALERTS: alertKey, SHOP_METRICS: scrapeKey })[key]!,
  )
  app = await workspace({ store, config, origin })
  await dashboard.release()
  await app.listen({ port: dashboard.port, host })
  save('SHOP_ALERTS', alertKey)
  save('SHOP_METRICS', scrapeKey)
  const am = template('alertmanager.yml')
    .replace('https://delivery.example', origin)
    .replace('/run/secrets/SHOP_ALERTS', 'SHOP_ALERTS')
    .replace('group_wait: 15s', 'group_wait: 1s')
    .replace('group_interval: 1m', 'group_interval: 1s')
  const scraping = template('prometheus.yml')
    .replaceAll('30s', '1s')
    .replaceAll('scheme: https', 'scheme: http')
    .replace('alerts.example:443', alerts.socket)
    .replace('delivery.example:443', dashboard.socket)
    .replace('orders.example:443', orders.socket)
    .replace('/run/secrets/SHOP_METRICS', 'SHOP_METRICS')
  assert.doesNotMatch(am + scraping, /\.example|\/run\/secrets\//)
  save('prometheus.yml', scraping)
  save('alertmanager.yml', am)
  save(
    'orders.rules.yml',
    template('orders.rules.yml')
      .replace('interval: 30s', 'interval: 1s')
      .replace('for: 2m', 'for: 2s'),
  )
  const opts = { env, cwd: scratch, stdio: 'inherit' } as const
  execFileSync('amtool', ['check-config', 'alertmanager.yml'], opts)
  execFileSync('promtool', ['check', 'config', 'prometheus.yml'], opts)
  await alerts.release()
  await launch('alertmanager', [
    '--config.file=alertmanager.yml',
    '--storage.path=am',
    '--cluster.listen-address=',
    '--web.listen-address=' + alerts.socket,
  ])
  await prom.release()
  await launch('prometheus', [
    '--config.file=prometheus.yml',
    '--storage.tsdb.path=prom',
    '--web.listen-address=' + prom.socket,
  ])
  const sample = async () => {
    const response = await fetch(origin + '/api/projects/SHOP/probes/availability', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + apiKey },
      redirect: 'error',
    })
    assert.equal(response.status, 200)
    return (await response.json()).status as string
  }
  await until('Alertmanager firing', () => store.count('SHOP', 'incident', 'open') === 1)
  const first = store.list('SHOP', 'incident')[0]!
  assert.equal(first.origin, 'alertmanager')
  assert.equal(first.resource, 'api')
  assert.equal(first.environment, 'live')
  assert.equal(await sample(), 'unhealthy')
  console.info('Received authenticated firing event and verified an unhealthy Prometheus sample.')
  const exported = 'vibeone_unresolved_incidents{job="vibeone-shop",severity="critical"}'
  await until('VibeOne metrics in Prometheus', async () => {
    const response = await fetch(
      'http://' + prom.socket + '/api/v1/query?query=' + encodeURIComponent(exported),
      { redirect: 'error' },
    )
    return (await response.json()).data?.result?.[0]?.value?.[1] === '1'
  })
  healthy = true
  await until(
    'matching Alertmanager recovery',
    () => store.get('SHOP', 'incident', first.id).status === 'resolved',
  )
  assert.equal(store.count('SHOP', 'incident'), 1)
  assert.equal(store.get('SHOP', 'incident', first.id).resolvedBy?.id, 'alertmanager')
  assert.equal(await sample(), 'healthy')
  console.info(
    'PASS · authenticated scrape, recovery of the same incident and healthy Prometheus query.',
  )
} finally {
  await Promise.allSettled(children.map(stop))
  await app?.close()
  for (const server of services) {
    server.closeAllConnections()
    server.close()
  }
  store.close()
  rmSync(scratch, { recursive: true, force: true })
}
