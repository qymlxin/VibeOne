import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { createServer } from '../apps/server/server.ts'
import type { Store } from '../apps/server/store.ts'
import { loadConfig } from '../apps/server/config.ts'
import { resourceRevision } from '../apps/server/probes.ts'
import { assessPrometheus } from '../apps/server/prometheus-data.ts'
import { targetRevision } from '../apps/server/promotions.ts'
import type { Release } from '../packages/contracts/model.ts'
import { rangeSelector } from '../packages/contracts/prometheus.ts'
import { matrix, limit, windowPolicy } from '../tests/prometheus-fixture.ts'
import { testKey } from '../tests/fixtures.ts'
import { freshUrl } from './urls.ts'

export function addWindowFixtures(
  config: { users: unknown[]; projects: unknown[] },
  source: Awaited<ReturnType<typeof createServer>>,
  store: Store,
) {
  const type = 'application/x-www-form-urlencoded'
  source.addContentTypeParser(type, { parseAs: 'string' }, (_request, text, done) =>
    done(null, text),
  )
  const pending = { ...windowPolicy, seconds: 3600, maxGapSeconds: 300 }
  for (const id of ['METRICD', 'METRICM']) {
    const path = '/prometheus-lab/' + id
    const bearer = 'PROM_READ_' + id
    let runs = 0
    source.post(path + '/api/v1/query', async (req, res) => {
      await delay(400)
      const params = new URLSearchParams(String(req.body))
      const end = Number(params.get('time')) * 1000
      const query = params.get('query')
      if (req.headers.authorization !== 'Bearer ' + testKey(bearer) || !end)
        return res.code(403).send({ error: 'private-error' })
      const data = matrix(end)
      if (query === rangeSelector(pending)) {
        for (const row of data.data.result)
          row.values = Array.from({ length: 15 }, (_, i) => [end / 1000 - 240 * (14 - i), '1'])
      } else if (query === rangeSelector(windowPolicy)) {
        runs++
        const sample = data.data.result[1]!.values[1]!
        if (runs === 1) sample[0] -= 8
        if (runs === 2) sample[1] = '0'
      } else return res.code(400).send({ error: 'private-error' })
      return res.send(data)
    })
    const actor = { id: 'operator_' + id, name: '平台运维' }
    const user = { id: actor.id, key: 'USER_' + id + '_OPS' }
    const shared = {
      type: 'prometheus',
      owner: '平台组',
      environment: 'stage',
      url: freshUrl + path,
      bearer,
      ...limit,
    }
    const project = {
      id,
      name: '监控验收',
      members: [{ ...actor, roles: ['admin'] }],
      resources: [
        { ...shared, id: 'orders-watch', name: '订单可用性', window: windowPolicy },
        { ...shared, id: 'instant', name: '当前值', query: 'private-expression' },
        { ...shared, id: 'archive', name: '上次结果', window: windowPolicy },
        { ...shared, id: 'pending', name: '支付可用性', environment: 'pay', window: pending },
      ],
      environments: [
        {
          id: 'stage',
          name: '订单验收',
          production: false,
          delivery: 'manual',
          checks: ['orders-watch'],
        },
        { id: 'pay', name: '支付观察', production: false, delivery: 'manual', checks: ['pending'] },
      ],
    }
    config.users.push(user)
    config.projects.push(project)
    const current = loadConfig({ users: [user], projects: [project] }, testKey).projects[0]!
    store.atomic(() => {
      const end = Math.floor(Date.now() / 1000) * 1000 - 90_000
      const archived = current.resources[2]!
      store.insert(id, 'probe', {
        ...assessPrometheus(JSON.stringify(matrix(end)), limit, end, { policy: windowPolicy, end }),
        resource: archived.id,
        checkedBy: actor,
        startedAt: new Date(end).toISOString(),
        latencyMs: 40,
        resourceRevision: resourceRevision(archived),
      })
      for (const environment of current.environments) {
        const at = new Date(Date.now() - 120_000).toISOString()
        const release: Release = {
          id: randomUUID(),
          environment: environment.id,
          production: false,
          delivery: 'manual',
          state: 'observing',
          checks: environment.checks,
          targetRevision: targetRevision(current, environment),
          at,
          createdBy: actor,
          artifact: 'orders:v2',
          fallback: 'orders:v1',
          strategy: '核对可用性',
          attempts: [
            {
              id: randomUUID(),
              at,
              action: 'deploy',
              state: 'succeeded',
              actor,
              dispatchedAt: at,
              receivedAt: at,
              receivedBy: actor,
              evidence: '已完成',
            },
          ],
        }
        store.insert(
          id,
          'requirement',
          {
            title: environment.name,
            description: '上线后等待完整观察窗口',
            owner: actor.id,
            createdBy: actor,
            stage: 'observation',
            priority: 1,
            tasks: [],
            taskSequence: 0,
            decisions: [],
            releases: [release],
            criteria: ['服务可用'],
            designs: [],
          },
          store.nextId(id),
        )
      }
    })
  }
}
