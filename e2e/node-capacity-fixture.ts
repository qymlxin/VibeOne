import { setTimeout as delay } from 'node:timers/promises'
import type { createServer } from '../apps/server/server.ts'
import type { Store } from '../apps/server/store.ts'
import { loadConfig } from '../apps/server/config.ts'
import { resourceRevision } from '../apps/server/probes.ts'
import { nodeMetrics } from '../apps/server/node-metrics.ts'
import { metrics, policy } from '../tests/node-capacity-fixture.ts'
import { testKey } from '../tests/fixtures.ts'
import { freshUrl } from './urls.ts'

export function addNodeFixtures(
  config: { users: unknown[]; projects: unknown[] },
  source: Awaited<ReturnType<typeof createServer>>,
  store: Store,
) {
  for (const id of ['VOLD', 'VOLM']) {
    const path = '/node-lab/' + id + '/metrics'
    const sequence = [
      metrics({ filesystem: 0 }),
      metrics({ avail_bytes: 99999, files_free: 799 }),
      metrics({ readonly: 1 }),
    ]
    source.get(path, async (_req, res) => {
      await delay(350)
      return res
        .type('text/plain; version=0.0.4; charset=utf-8')
        .send(sequence.shift() ?? metrics())
    })
    const actor = { id: 'operator_' + id, name: '平台运维' }
    const user = { id: actor.id, key: 'USER_' + id + '_OPS' }
    const shared = { type: 'node', owner: '平台组', environment: 'stage', url: freshUrl + path }
    const project = {
      id,
      name: '主机巡检',
      members: [{ ...actor, roles: ['admin'] }],
      resources: [
        { ...shared, id: 'orders-volume', name: '订单主机 · 数据盘', capacity: policy },
        { ...shared, id: 'memory', name: '内存巡检' },
        { ...shared, id: 'archive', name: '归档盘', capacity: policy },
      ],
      environments: [
        {
          id: 'stage',
          name: '订单验收',
          production: false,
          delivery: 'manual',
          checks: ['orders-volume'],
        },
      ],
    }
    config.users.push(user)
    config.projects.push(project)
    const saved = loadConfig({ users: [user], projects: [project] }, testKey).projects[0]!
      .resources[2]!
    store.atomic(() =>
      store.insert(id, 'probe', {
        ...nodeMetrics(metrics(), policy),
        resource: saved.id,
        checkedBy: actor,
        startedAt: new Date(Date.now() - 660_000).toISOString(),
        latencyMs: 40,
        resourceRevision: resourceRevision(saved),
      }),
    )
  }
}
