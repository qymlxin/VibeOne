// Disposable Linux integration exercise. Only the local root filesystem and ephemeral loopback listeners.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { loadConfig } from '../apps/server/config.ts'
import { Probes } from '../apps/server/probes.ts'
import { createServer } from '../apps/server/server.ts'
import { Store } from '../apps/server/store.ts'
import type { Probe } from '../packages/contracts/model.ts'
import { meetsCapacity } from '../packages/contracts/node-capacity.ts'
import { localLab } from './local-lab.ts'

const binary = process.argv[2] ?? 'node_exporter'
assert.ok(
  process.argv.length <= 3 && ['node_exporter', 'prometheus-node-exporter'].includes(binary),
  'Specify node_exporter or prometheus-node-exporter on PATH',
)
assert.equal(
  process.platform,
  'linux',
  'Use a disposable Linux host with node_exporter 1.9 or newer',
)
const lab = localLab()
const store = new Store(':memory:')
let app: Awaited<ReturnType<typeof createServer>> | undefined

async function exporter(filesystem: boolean) {
  const endpoint = await lab.reserve()
  await endpoint.release()
  const child = await lab.launch(
    binary,
    [
      '--web.listen-address=' + endpoint.socket,
      '--log.level=error',
      '--collector.disable-defaults',
      '--collector.meminfo',
      ...(filesystem
        ? [
            '--collector.filesystem',
            '--collector.filesystem.mount-points-include=^/$',
            '--collector.filesystem.fs-types-include=.+',
          ]
        : []),
    ],
    () => {},
  )
  const url = 'http://' + endpoint.socket + '/metrics'
  await lab.until('node_exporter readiness', async () => {
    const response = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(1500),
    }).catch(() => undefined)
    await response?.body?.cancel()
    return response?.status === 200
  })
  return { child, url }
}

try {
  const full = await exporter(true)
  const memory = await exporter(false)
  const key = randomBytes(32).toString('hex')
  const policy = { mountpoint: '/', minMemoryPercent: 1, minSpacePercent: 1, minInodesPercent: 1 }
  const common = {
    type: 'node',
    name: 'Isolated Linux',
    owner: 'Ops',
    environment: 'lab',
    url: full.url,
    capacity: policy,
  }
  const config = loadConfig(
    {
      users: [
        { id: 'admin', key: 'LAB_ADMIN' },
        { id: 'operator', key: 'LAB_OPS' },
      ],
      projects: [
        {
          id: 'HOST',
          name: 'Node Exporter lab',
          members: [
            { id: 'admin', name: 'Admin', roles: ['admin'] },
            { id: 'operator', name: 'Operator', roles: ['operator'] },
          ],
          resources: [
            { ...common, id: 'root' },
            { ...common, id: 'space', capacity: { ...policy, minSpacePercent: 100 } },
            { ...common, id: 'inodes', capacity: { ...policy, minInodesPercent: 100 } },
            { ...common, id: 'memory', capacity: { ...policy, minMemoryPercent: 100 } },
            {
              ...common,
              id: 'missing',
              capacity: { ...policy, mountpoint: '/not-in-lab-inventory' },
            },
            { ...common, id: 'disabled', url: memory.url },
            { ...common, id: 'legacy', url: memory.url, capacity: undefined },
          ],
        },
      ],
    },
    (name) => (name === 'LAB_OPS' ? key : randomBytes(32).toString('hex')),
  )
  const service = await createServer({ config, store, origin: 'http://127.0.0.1' })
  app = service
  function redacted(value: unknown) {
    const output = JSON.stringify(value)
    assert.ok(
      ![
        key,
        full.url,
        memory.url,
        'mountpoint',
        '/not-in-lab-inventory',
        '/dev/',
        'node_filesystem_',
        'node_memory_',
        'device_error',
      ].some((x) => output.includes(x)),
      'Unexpected host detail',
    )
  }
  async function sample(id: string, expected: Probe['status'] | 'measured', hint?: RegExp) {
    const response = await service.inject({
      method: 'POST',
      url: '/api/projects/HOST/probes/' + id,
      headers: { host: '127.0.0.1', authorization: 'Bearer ' + key },
      payload: {},
    })
    assert.equal(response.statusCode, 200)
    const probe = response.json<Probe>()
    redacted(probe)
    if (expected === 'measured')
      assert.ok(
        probe.status === 'healthy' || probe.status === 'unhealthy',
        id + ' · ' + probe.summary,
      )
    else assert.equal(probe.status, expected, id + ' · ' + probe.summary)
    if (hint) assert.match(probe.summary, hint)
    if (id === 'root' && expected === 'healthy') assert.ok(meetsCapacity(policy, probe.capacity))
    else assert.equal(probe.capacity, undefined)
    return probe
  }
  const root = await sample('root', 'healthy')
  console.log('PASS root filesystem · ' + root.summary)
  await sample('space', 'unhealthy', /可用磁盘 .*<\s100%/)
  await sample('inodes', 'unhealthy', /空闲 inode .*<\s100%/)
  await sample('memory', 'unhealthy', /可用内存 .*<\s100%/)
  console.log('PASS independent memory, disk and inode thresholds')
  await sample('missing', 'unknown', /挂载点/)
  await sample('disabled', 'unknown', /采集/)
  console.log('PASS missing mount and disabled filesystem collector')
  await sample('legacy', 'measured', /可用内存 \d+\.\d%/)
  const scheduled = await new Probes().scheduled(config, 'HOST', config.projects[0]!.resources[0]!)
  assert.equal(scheduled?.status, 'healthy')
  assert.equal(store.count('HOST', 'probe'), 7)
  redacted(scheduled)
  console.log('PASS legacy memory and isolated scheduled reads')
  await lab.stop(full.child)
  await sample('root', 'unknown')
  redacted([store.history('HOST'), store.list('HOST', 'probe')])
  console.log('PASS stopped exporter and redaction')
} finally {
  await lab.close()
  await app?.close()
  store.close()
}
