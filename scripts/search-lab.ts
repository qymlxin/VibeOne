// Real cluster changes run only inside an unprivileged, temporary standalone search instance.
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { measure } from '../apps/server/probes.ts'
import { loadConfig } from '../apps/server/config.ts'
import { localLab } from './local-lab.ts'
const elastic = process.argv[3] === '--elastic'
const engine = elastic ? 'elasticsearch' : 'opensearch'
const label = elastic ? 'Elasticsearch' : 'OpenSearch'
const home = resolve(process.argv[2] || '.')
assert.ok(
  process.getuid?.() && process.argv.length === (elastic ? 4 : 3),
  'Pass a disposable archive directory and optionally --elastic as an unprivileged user',
)
assert.deepEqual(
  readdirSync(join(home, 'plugins')),
  [],
  'Use a stock standalone archive with no extra plugins',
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
    engine + '.yml',
    JSON.stringify({
      'cluster.name': clusterName,
      'node.name': 'standalone',
      'network.host': lab.host,
      'http.port': http.port,
      'transport.port': transport.port,
      'discovery.type': 'single-node',
      'path.logs': lab.scratch + '/logs',
      'path.data': lab.scratch + '/data',
      ...(elastic
        ? {
            'xpack.security.enabled': true,
            'xpack.security.autoconfiguration.enabled': false,
            'xpack.security.authc.api_key.enabled': true,
            'xpack.ml.enabled': false,
            'ingest.geoip.downloader.enabled': false,
          }
        : {}),
    }),
  )
  Object.assign(lab.env, {
    [elastic ? 'ES_PATH_CONF' : 'OPENSEARCH_PATH_CONF']: lab.scratch,
    [elastic ? 'ES_JAVA_OPTS' : 'OPENSEARCH_JAVA_OPTS']:
      '-Xms512m -Xmx512m -XX:ActiveProcessorCount=2',
  })
  const setup: Record<string, string> = {}
  if (elastic) {
    const password = randomBytes(30).toString('hex')
    lab.save(
      'roles.yml',
      JSON.stringify({
        exercise: {
          cluster: ['monitor', 'manage_own_api_key'],
          indices: [{ names: ['synthetic'], privileges: ['manage'] }],
        },
      }),
    )
    lab.save('users', '')
    lab.save('users_roles', '')
    execFileSync(
      join(home, 'bin', 'elasticsearch-users'),
      ['useradd', 'exercise', '-r', 'exercise'],
      {
        input: password + '\n' + password + '\n',
        env: lab.env,
        cwd: lab.scratch,
        timeout: 15000,
        stdio: 'pipe',
      },
    )
    setup.authorization = 'Basic ' + Buffer.from('exercise:' + password).toString('base64')
  }
  const makeConfig = (access?: string) =>
    loadConfig(
      {
        users: [{ id: 'admin', key: 'ADMIN_KEY' }],
        projects: [
          {
            id: 'LAB',
            name: 'Search',
            members: [{ id: 'admin', name: 'Operator', roles: ['admin'] }],
            environments: [
              {
                id: 'live',
                name: 'Lab',
                production: false,
                delivery: 'manual',
                checks: ['search'],
              },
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
                scheme: elastic ? 'ApiKey' : 'Bearer',
              },
            ],
          },
        ],
      },
      (key) => (key === 'SEARCH_READ' && access ? access : randomBytes(32).toString('hex')),
    )
  let config = makeConfig()
  const resource = config.projects[0]!.resources[0]!
  assert.equal(resource.type, 'search')
  await Promise.all([http.release(), transport.release()])
  const child = await lab.launch(join(home, 'bin', engine), [], (part) => {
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
      headers: setup,
      signal: AbortSignal.timeout(2000),
    }).catch(() => null)
    return info?.ok === true && (await info.json()).cluster_name === clusterName
  }
  const provision = async (path: string, body: unknown) => {
    assert.ok(await owns())
    const result = await fetch(url + '/synthetic' + path, {
      method: 'PUT',
      headers: { ...setup, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    })
    assert.ok(result.ok)
    assert.equal((await result.json()).acknowledged, true)
  }
  await lab.until(label + ' readiness', owns)
  if (elastic) {
    assert.equal(await read(), 'unknown')
    const result = await fetch(url + '/_security/api_key', {
      method: 'POST',
      headers: { ...setup, 'content-type': 'application/json' },
      redirect: 'error',
      body: JSON.stringify({
        name: 'check',
        expiration: '5m',
        role_descriptors: { probe: { cluster: ['monitor'] } },
      }),
      signal: AbortSignal.timeout(15000),
    })
    assert.equal(result.status, 200)
    const { encoded } = await result.json()
    assert.ok(typeof encoded === 'string' && encoded.length > 0)
    config = makeConfig(encoded)
  }
  await lab.until('healthy cluster', async () => (await read()) === 'healthy')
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
    label + ' · isolated cluster, yellow threshold, green recovery and offline checks passed',
  )
} catch (error) {
  console.error(diagnostics)
  throw error
} finally {
  await lab.close()
}
