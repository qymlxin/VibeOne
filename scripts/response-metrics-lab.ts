// Isolated acceptance exercise. All listeners use loopback and generated credentials.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { executeCommand } from '../apps/server/commands.ts'
import { loadConfig } from '../apps/server/config.ts'
import { Runs } from '../apps/server/runs.ts'
import { createServer as workspace } from '../apps/server/server.ts'
import { Store } from '../apps/server/store.ts'
import { localLab } from './local-lab.ts'

const names = {
  VibeOneUnclaimedCriticalIncident: 'critical',
  VibeOneUnresolvedCriticalIncident: 'critical',
  VibeOneReviewsPending: 'warning',
  VibeOneCorrectiveActionsOverdue: 'warning',
  VibeOneResponseMetricsUnavailable: 'warning',
} as const
type Alert = keyof typeof names
const template = (part: string) =>
  readFileSync(
    new URL('../deploy/examples/monitoring/response.' + part + '.yml', import.meta.url),
    'utf8',
  )
const key = () => randomBytes(32).toString('hex')
const scrapeKey = key(),
  receiverKey = key()
const config = loadConfig(
  {
    users: [
      { id: 'first', key: 'FIRST_KEY' },
      { id: 'second', key: 'SECOND_KEY' },
    ],
    projects: [
      {
        id: 'SHOP',
        name: 'Private lab project',
        metricsKey: 'SHOP_METRICS',
        members: [
          { id: 'first', name: 'Primary operator', roles: ['admin'] },
          { id: 'second', name: 'Relief operator', roles: ['operator'] },
        ],
      },
    ],
  },
  (ref) => (ref === 'SHOP_METRICS' ? scrapeKey : key()),
)

let now = '2027-02-28T22:00:00.000Z'
const store = new Store(':memory:', () => now)
const runs = new Runs(store)
const project = config.projects[0]!
const command = (input: object) =>
  executeCommand({ store, project, member: project.members[0]! }, runs, randomUUID(), input)
function incident(severity: 'critical' | 'warning') {
  const { id } = command({
    type: 'incident.report',
    title: 'Private exercise',
    detail: 'Private trace',
    severity,
  })
  return (input: object) =>
    command({ ...input, id, version: store.get(project.id, 'incident', id).version })
}

const { host, scratch, env, reserve, save, launch, until, close } = localLab()
let app: Awaited<ReturnType<typeof workspace>> | undefined
const firing = new Map<Alert, string>()
const resolved = new Set<Alert>()
let rejected = false
async function expectAlert(alert: Alert, state: 'firing' | 'resolved') {
  await until(alert + ' ' + state, () => {
    if (rejected) throw Error('Unexpected receiver, credential, label or notification')
    return state === 'firing' ? firing.has(alert) : resolved.has(alert)
  })
}
try {
  // No notification may carry workload text or the project or target labels.
  const oncall = await reserve(
    createServer(async (req, res) => {
      try {
        assert.equal(req.method, 'POST')
        assert.equal(req.url, '/alertmanager')
        assert.equal(req.headers.authorization, 'Bearer ' + receiverKey)
        let text = ''
        for await (const chunk of req) {
          text += chunk
          assert.ok(text.length < 64 * 1024)
        }
        assert.ok(!text.includes(scrapeKey) && !text.includes(receiverKey))
        assert.doesNotMatch(text, /SHOP|Private|vibeone_project|Primary operator|Relief operator/)
        const body = JSON.parse(text)
        assert.equal(body.receiver, 'external-oncall')
        assert.ok(Array.isArray(body.alerts) && body.alerts.length)
        for (const alert of body.alerts) {
          const name = alert.labels.alertname as Alert
          assert.ok(Object.hasOwn(names, name))
          assert.deepEqual(alert.labels, {
            alertname: name,
            severity: names[name],
            vibeone_route: 'external-response',
          })
          assert.deepEqual(Object.keys(alert.annotations), ['summary'])
          assert.ok(alert.fingerprint)
          if (alert.status === 'firing') firing.set(name, alert.fingerprint)
          else {
            assert.equal(alert.status, 'resolved')
            assert.equal(firing.get(name), alert.fingerprint)
            resolved.add(name)
          }
        }
        res.writeHead(204).end()
      } catch {
        rejected = true
        res.writeHead(400).end()
      }
    }),
  )
  const dashboard = await reserve(),
    alerts = await reserve(),
    prom = await reserve()
  const origin = 'http://' + dashboard.socket
  const start = async () => {
    app = await workspace({ store, config, origin })
    await app.listen({ port: dashboard.port, host })
  }
  save('SHOP_METRICS', scrapeKey)
  save('EXTERNAL_ONCALL', receiverKey)
  save('response.test.yml', template('test'))
  save('response.rules.yml', template('rules'))
  const opts = { env, cwd: scratch, stdio: 'inherit', timeout: 30_000 } as const
  execFileSync('promtool', ['check', 'rules', 'response.rules.yml'], opts)
  execFileSync('promtool', ['test', 'rules', 'response.test.yml'], opts)

  // Keep the shipped thresholds. Only shorten polling, pending times and notification waits.
  const rules = template('rules')
    .replace('interval: 30s', 'interval: 1s')
    .replaceAll(/for: [0-9]+m/g, 'for: 2s')
    .replace(/(absent\(max\([^\n]+\n\s*)for: 2s/, '$1for: 10s')
  const scrape = template('prometheus')
    .replaceAll('30s', '1s')
    .replaceAll('scheme: https', 'scheme: http')
    .replace('alerts.example:443', alerts.socket)
    .replace('delivery.example:443', dashboard.socket)
    .replace('/run/secrets/SHOP_METRICS', 'SHOP_METRICS')
    .replace('response.rules.yml', 'live.rules.yml')
  const route = template('alertmanager')
    .replace('https://oncall.example', 'http://' + oncall.socket)
    .replace('/run/secrets/EXTERNAL_ONCALL', 'EXTERNAL_ONCALL')
    .replace('group_wait: 30s', 'group_wait: 1s')
    .replace('group_interval: 5m', 'group_interval: 1s')
    .replace(
      '  - name: example-unmatched',
      '  - name: example-unmatched\n    webhook_configs:\n      - url: http://' +
        oncall.socket +
        '/unexpected',
    )
  assert.doesNotMatch(scrape + route, /\.example|\/run\/secrets|\/api\/hooks\//)
  save('prometheus.yml', scrape)
  save('alertmanager.yml', route)
  save('live.rules.yml', rules)
  execFileSync('amtool', ['check-config', 'alertmanager.yml'], opts)
  execFileSync(
    'amtool',
    [
      'config',
      'routes',
      'test',
      '--config.file=alertmanager.yml',
      '--verify.receivers=external-oncall',
      'vibeone_route=external-response',
      'vibeone_project=SHOP',
    ],
    opts,
  )
  execFileSync('promtool', ['check', 'config', 'prometheus.yml'], opts)
  console.info('PASS · rule tests and exclusive external route')

  const send = incident('critical')
  now = '2027-02-28T22:05:00.000Z'
  await dashboard.release()
  await start()
  await alerts.release()
  await launch('alertmanager', [
    '--log.level=error',
    '--config.file=alertmanager.yml',
    '--storage.path=am',
    '--cluster.listen-address=',
    '--web.listen-address=' + alerts.socket,
    '--web.external-url=http://' + alerts.socket,
  ])
  await prom.release()
  await launch('prometheus', [
    '--log.level=error',
    '--config.file=prometheus.yml',
    '--storage.tsdb.path=prom',
    '--web.listen-address=' + prom.socket,
    '--web.external-url=http://' + prom.socket,
  ])
  async function sample(metric: string, n: number, level = 'critical') {
    const selector = 'vibeone_' + metric + '{job="vibeone-response",severity="' + level + '"}'
    const address = 'http://' + prom.socket + '/api/v1/query?query=' + encodeURIComponent(selector)
    await until(metric, async () => {
      const response = await fetch(address, {
        redirect: 'error',
        signal: AbortSignal.timeout(3000),
      })
      assert.equal(response.status, 200)
      const items = (await response.json()).data?.result
      return items?.length === 1 && items[0].value[1] === String(n)
    })
  }
  const waiting = 'VibeOneUnclaimedCriticalIncident'
  const unresolved = 'VibeOneUnresolvedCriticalIncident'
  const reviews = 'VibeOneReviewsPending'
  const overdue = 'VibeOneCorrectiveActionsOverdue'
  const unavailable = 'VibeOneResponseMetricsUnavailable'
  await expectAlert(waiting, 'firing')
  await sample('oldest_unacknowledged_incident_age_seconds', 300)
  send({ type: 'incident.acknowledge' })
  send({ type: 'incident.handover', to: 'second', note: 'Private handover' })
  now = '2027-02-28T23:00:00.000Z'
  await expectAlert(waiting, 'resolved')
  await expectAlert(unresolved, 'firing')
  await sample('handed_over_incidents', 1)
  await sample('oldest_unresolved_incident_age_seconds', 3600)
  await sample('oldest_unacknowledged_incident_age_seconds', 0)
  console.info('PASS · private scrape, acknowledgment, handover and uninterrupted incident age')

  const recover = { type: 'incident.resolve', resolution: 'Private recovery' }
  send(recover)
  const related = Array.from({ length: 4 }, () => incident('warning'))
  for (const other of related) other(recover)
  await expectAlert(unresolved, 'resolved')
  await expectAlert(reviews, 'firing')
  await sample('incidents_awaiting_review', 4, 'warning')
  await sample('incidents_awaiting_review', 1)
  await sample('handed_over_incidents', 0)
  const review = {
    type: 'incident.review',
    causeStatus: 'confirmed',
    impact: 'Private impact',
    cause: 'Private cause',
    recovery: 'Private test',
  }
  for (const other of related) other({ ...review, actions: [], noAction: 'Private review' })
  send({
    ...review,
    actions: [
      { title: 'Private follow-up', owner: 'second', due: '2027-02-28' },
      { title: 'Private check', owner: 'second', due: '2027-03-01' },
    ],
  })
  await expectAlert(reviews, 'resolved')
  await sample('open_corrective_actions', 2)
  await sample('overdue_corrective_actions', 0)
  console.info('PASS · five independent recoveries, review backlog and resolution')

  now = '2027-03-01T00:00:00.000Z'
  await expectAlert(overdue, 'firing')
  await sample('overdue_corrective_actions', 1)
  const verify = { type: 'incident.action', note: 'Private evidence', change: { kind: 'verify' } }
  send({ ...verify, action: 'A-1' })
  await expectAlert(overdue, 'resolved')
  await sample('open_corrective_actions', 1)
  send({ ...verify, action: 'A-2' })
  await sample('open_corrective_actions', 0)
  console.info('PASS · UTC deadline boundary, per-action count and verification')

  assert.ok(!firing.has(unavailable))
  await app!.close()
  app = undefined
  await expectAlert(unavailable, 'firing')
  await start()
  await expectAlert(unavailable, 'resolved')
  await sample('unresolved_incidents', 0)
  assert.equal(store.count(project.id, 'incident'), 5)
  assert.equal(store.count(project.id, 'incident', 'resolved'), 5)
  assert.equal(firing.size, 5)
  assert.equal(resolved.size, 5)
  assert.ok(!rejected)
  console.info(
    'PASS · scrape outage, recovery and five external alert pairs without incident feedback',
  )
} finally {
  await close()
  await app?.close()
  store.close()
}
