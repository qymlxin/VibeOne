import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { prepareHostProxy } from '../packages/contracts/host-proxy.ts'
import { labRoutes, site } from '../scripts/host-proxy-lab.ts'

for (const proxy of ['nginx', 'traefik'] as const) {
  test(proxy + ' can balance two loopback replicas without changing the default template', () => {
    const original = prepareHostProxy({ ...site, proxy })
    assert.deepEqual(labRoutes(proxy, 4318), original)
    for (const port of [0, 80, 4318, 4318.5, 65536]) {
      assert.throws(() => labRoutes(proxy, 4318, port))
    }
    const { content } = labRoutes(proxy, 4318, 4319)
    if (proxy === 'nginx') {
      assert.match(
        content,
        /^upstream vo_load \{ server 127\.0\.0\.1:4318; server 127\.0\.0\.1:4319; \}/,
      )
      assert.doesNotMatch(content, /proxy_pass http:\/\/127/)
      assert.equal(
        content.match(/proxy_pass http:\/\/vo_load;/g)?.length,
        original.content.match(/proxy_pass /g)?.length,
      )
      assert.ok(content.includes('proxy_next_upstream off;'))
    } else {
      assert.match(
        content,
        /- url: "http:\/\/127\.0\.0\.1:4318"\n +- url: "http:\/\/127\.0\.0\.1:4319"/,
      )
      assert.equal(content.match(/- url:/g)?.length, 2)
    }
  })
}

function run(...args: string[]) {
  const result = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      'scripts/load-lab.ts',
      '--cluster',
      '--size',
      '110',
      '--clients',
      '4',
      '--cycles',
      '2',
      ...args,
    ],
    {
      encoding: 'utf8',
      timeout: 240_000,
      env: {
        ...process.env,
        PGHOST: '/no-such-socket',
        PGSERVICE: 'unused',
        VIBEONE_DATABASE_URL: 'host=/no-such-socket',
        VIBEONE_ORIGIN: 'invalid',
        VIBEONE_CONFIG: '/no-such-config',
      },
    },
  )
  assert.ifError(result.error)
  return result
}

test('long runs stay bounded and preserve the pilot limit', () => {
  for (const [flags, expected] of [
    [['--cluster', '--cycles', '129'], /1 to 128/],
    [['--cycles', '33'], /1 to 32/],
    [['--clients', '48', '--cycles', '6'], /at most 240/],
  ] as const) {
    const result = spawnSync(
      process.execPath,
      ['--experimental-strip-types', 'scripts/load-lab.ts', ...flags],
      { encoding: 'utf8', timeout: 15000 },
    )
    assert.equal(result.status, 1)
    assert.match(result.stderr, expected)
  }
})

test('cluster load cannot accept a database, a URL or ambiguous switches', () => {
  for (const args of [
    ['--cluster'],
    ['--database', 'existing'],
    ['--url', 'https://invalid.invalid'],
  ]) {
    const result = run(...args)
    assert.equal(result.status, 1)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, /Duplicate options|Unknown option/)
  }
})

if (process.env.VIBEONE_CLUSTER_LOAD_LAB === '1') {
  const requested = process.env.VIBEONE_HOST_PROXY_LAB
  const gateways = ['nginx', 'traefik'].filter(
    (name) => requested === name || requested === 'loopback',
  )
  for (const gateway of [null, ...gateways]) {
    test(
      (gateway ?? 'direct') +
        ' recovers both replicas and deduplicates writes after a database restart',
      () => {
        const result = run('--start', 'pooled', ...(gateway ? ['--gateway', gateway] : []))
        assert.equal(result.status, 0, result.stderr)
        const report = JSON.parse(result.stdout)
        assert.equal(report.cluster, true)
        assert.equal(report.gateway, gateway)
        assert.equal(report.server.runtime, 'go')
        assert.equal(report.server.replicas, 2)
        assert.equal(report.server.restartedReplicas, 2)
        assert.equal(report.server.database, 'postgresql')
        assert.equal(report.server.pageChecksums, 'ok')
        assert.equal(report.workspace.preparedConnectionsUsed, 4)
        assert.equal(report.workspace.openingMs.count, 4)
        assert.equal(report.workspace.subsequentMs.count, 4)
        assert.equal(report.milliseconds.count, 96)
        assert.equal(Object.keys(report.operations).length, 12)
        assert.equal(Object.keys(report.warmupBodyBytes).length, 12)
        assert.ok(Object.values<number>(report.warmupBodyBytes).every((bytes) => bytes > 0))
        assert.equal(report.verifiedQueues.releases, 66)
        assert.equal(report.verifiedQueues.active, 44)
        assert.equal(report.verifiedQueues.backlog, 44)
        assert.equal(report.verifiedQueues.search, 5)
        assert.ok(report.verifiedQueues.mine > 0 && report.verifiedQueues.reviews > 0)
        assert.ok(Object.values<{ count: number }>(report.operations).every((op) => op.count === 8))
        assert.equal(report.requirements, 110)
        assert.equal(report.audit, 128)
        for (const count of ['tickets', 'comments', 'requests', 'receipts'])
          assert.equal(report[count], 9)
        assert.equal(report.integrity, 'ok')
        assert.doesNotMatch(
          result.stdout + result.stderr,
          /desk\.corp\.test|127\.0\.0\.1|USER_|Bearer|BEGIN (?:PRIVATE KEY|CERTIFICATE)|[a-f0-9]{64}|vo-load-pg-/,
        )
      },
    )
  }
}
