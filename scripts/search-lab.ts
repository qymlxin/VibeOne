// Real cluster changes run only inside an unprivileged, temporary OpenSearch Core instance.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { measure } from '../apps/server/probes.ts'
import { loadConfig } from '../apps/server/config.ts'
import { localLab } from './local-lab.ts'
const home = resolve(process.argv[2] || '.')
assert.ok(
  process.getuid?.() && process.argv.length === 3,
  'Pass the path of a disposable OpenSearch Core distribution as an unprivileged user',
)
assert.deepEqual(
  readdirSync(join(home, 'plugins')),
  [],
  'Use a stock standalone OpenSearch Core archive',
)
const lab = localLab()
const clusterName = 'lab-' + randomBytes(8).toString('hex')
let diagnostics = ''
try {
  const http = await lab.reserve(),
    transport = await lab.reserve()
  const url = 'http://' + http.socket
  for (const file of ['jvm.options', 'log4j2.properties']) {
    lab.save(file, readFileSync(join(home, 'config', file), 'utf8'))
  }
  lab.save(
    'opensearch.yml',
    JSON.stringify({
      'cluster.name': clusterName,
      'node.name': 'standalone',
      'network.host': lab.host,
      'http.port': http.port,
      'transport.port': transport.port,
      'discovery.type': 'single-node',
      'path.logs': lab.scratch + '/logs',
      'path.data': lab.scratch + '/data',
    }),
  )
  Object.assign(lab.env, {
    OPENSEARCH_PATH_CONF: lab.scratch,
    OPENSEARCH_JAVA_OPTS: '-Xms384m -Xmx384m -XX:ActiveProcessorCount=2',
  })
  const config = loadConfig(
    {
      users: [{ id: 'admin', key: 'ADMIN_KEY' }],
      projects: [
        {
          id: 'LAB',
          name: 'Search',
          members: [{ id: 'admin', name: 'Operator', roles: ['admin'] }],
          environments: [
            { id: 'live', name: 'Lab', production: false, delivery: 'manual', checks: ['search'] },
          ],
          resources: [
            {
              id: 'search',
              type: 'search',
              name: 'Search health',
              owner: 'Operations',
              environment: 'live',
              url,
              bearer: 'SEARCH_READ',
            },
          ],
        },
      ],
    },
    () => randomBytes(32).toString('hex'),
  )
  const resource = config.projects[0]!.resources[0]!
  assert.equal(resource.type, 'search')
  await Promise.all([http.release(), transport.release()])
  const child = await lab.launch(join(home, 'bin', 'opensearch'), [], (part) => {
    diagnostics = (diagnostics + part).slice(-1200)
  })
  const read = async (minimum: 'green' | 'yellow' = 'green') => {
    const reading = await measure(config, { ...resource, minimum })
    assert.ok(!JSON.stringify(reading).includes(clusterName))
    return reading.status
  }
  const owns = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return false
    const info = await fetch(url + '/', {
      redirect: 'error',
      signal: AbortSignal.timeout(2000),
    }).catch(() => null)
    return info?.ok === true && (await info.json()).cluster_name === clusterName
  }
  const provision = async (path: string, body: unknown) => {
    assert.ok(await owns())
    const result = await fetch(url + '/synthetic' + path, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    })
    assert.ok(result.ok)
    assert.equal((await result.json()).acknowledged, true)
  }
  await lab.until(
    'OpenSearch readiness',
    async () => (await owns()) && (await read()) === 'healthy',
  )
  await provision('', { settings: { number_of_shards: 1, number_of_replicas: 1 } })
  await lab.until(
    'yellow health',
    async () => (await read()) === 'unhealthy' && (await read('yellow')) === 'healthy',
  )
  await provision('/_settings', { index: { number_of_replicas: 0 } })
  await lab.until('green health', async () => (await read()) === 'healthy')
  await lab.stop(child)
  assert.equal(await read(), 'unknown')
  console.info(
    'OpenSearch · isolated cluster, yellow threshold, green recovery and offline checks passed',
  )
} catch (error) {
  console.error(diagnostics)
  throw error
} finally {
  await lab.close()
}
