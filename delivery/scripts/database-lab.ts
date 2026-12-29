// Optional isolated exercise. No reads from a customer's service or configuration.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { lookup, setDefaultResultOrder } from 'node:dns/promises'
import { existsSync, readFileSync } from 'node:fs'
import { setDefaultCACertificates } from 'node:tls'
import { loadConfig } from '../apps/server/config.ts'
import { measure } from '../apps/server/probes.ts'
import { localLab } from './local-lab.ts'

assert.ok(process.getuid?.(), 'Use an unprivileged account')
setDefaultResultOrder('ipv4first')
assert.ok(
  (await lookup('localhost', { all: true })).every(
    ({ address }) => address === '127.0.0.1' || address === '::1',
  ),
)
const lab = localLab()
const { scratch, env, save, launch, until, reserve, stop } = lab
const opts = { cwd: scratch, env, stdio: 'ignore' as const, timeout: 45000 }
const privateKey = () => randomBytes(32).toString('hex')
const password = privateKey(),
  cacheKey = privateKey()
const sql = [
  '--no-defaults',
  '--datadir=' + scratch + '/data',
  '--mysqlx=OFF',
  '--secure-file-priv=NULL',
  '--skip-log-bin',
]
const ready = (file: string, re: RegExp) =>
  existsSync(scratch + '/' + file) && re.test(readFileSync(scratch + '/' + file, 'utf8'))
try {
  execFileSync('mysqld', [...sql, '--initialize', '--log-error=' + scratch + '/init.log'], opts)
  save(
    'users.sql',
    "CREATE USER 'watch'@'127.0.0.1' IDENTIFIED BY '" + password + "' REQUIRE SSL;\n",
  )
  for (const domain of ['localhost', 'mismatch.invalid']) {
    const mysql = await reserve(),
      redis = await reserve()
    const path = scratch + '/' + domain
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '1',
        '-subj',
        '/CN=' + domain,
        '-addext',
        'subjectAltName=DNS:' + domain,
        '-keyout',
        path + '.key',
        '-out',
        path + '.crt',
      ],
      opts,
    )
    const matches = domain === 'localhost'
    const config = loadConfig(
      {
        users: [{ id: 'admin', key: 'ADMIN_KEY' }],
        projects: [
          {
            id: 'LAB',
            name: 'Isolated TLS',
            members: [{ id: 'admin', name: 'Operator', roles: ['admin'] }],
            environments: [
              {
                id: 'live',
                name: 'Lab',
                production: false,
                delivery: 'manual',
                checks: ['mysql', 'redis'],
              },
            ],
            resources: ['mysql', 'redis'].map((type) => ({
              id: type,
              name: type,
              type,
              user: 'watch',
              host: 'localhost',
              port: type === 'mysql' ? mysql.port : redis.port,
              password: type === 'mysql' ? 'MYSQL_PASSWORD' : 'REDIS_PASSWORD',
              environment: 'live',
              owner: 'Operations',
            })),
          },
        ],
      },
      (key) =>
        key === 'MYSQL_PASSWORD' ? password : key === 'REDIS_PASSWORD' ? cacheKey : privateKey(),
    )
    const targets = config.projects[0]!.resources
    save(
      domain + '.conf',
      [
        'bind 127.0.0.1',
        'port 0',
        'tls-port ' + redis.port,
        'protected-mode yes',
        'tls-cert-file "' + path + '.crt"',
        'tls-key-file "' + path + '.key"',
        'tls-ca-cert-file "' + path + '.crt"',
        'tls-auth-clients no',
        'tls-protocols "TLSv1.2 TLSv1.3"',
        'dir "' + scratch + '"',
        'save ""',
        'appendonly no',
        'logfile "' + path + '.redis.log"',
        'user default off',
        'user watch on >' + cacheKey + ' -@all +ping',
        '',
      ].join('\n'),
    )
    await redis.release()
    const cache = await launch('redis-server', [path + '.conf'], () => {})
    await until('Redis TLS', () => ready(domain + '.redis.log', /Ready to accept connections/i))
    await mysql.release()
    const db = await launch(
      'mysqld',
      [
        ...sql,
        '--port=' + mysql.port,
        '--bind-address=127.0.0.1',
        '--skip-name-resolve',
        '--socket=' + scratch + '/db.sock',
        '--pid-file=' + scratch + '/db.pid',
        '--require-secure-transport=ON',
        '--ssl-ca=' + path + '.crt',
        '--ssl-key=' + path + '.key',
        '--ssl-cert=' + path + '.crt',
        '--log-error=' + path + '.mysql.log',
        ...(matches ? ['--init-file=' + scratch + '/users.sql'] : []),
      ],
      () => {},
    )
    await until('MySQL TLS', () => ready(domain + '.mysql.log', /ready for connections/i))
    async function check(status: 'healthy' | 'unknown', wrongPassword = false) {
      for (const target of targets) {
        const reading = await measure(
          wrongPassword ? { ...config, secret: privateKey } : config,
          target,
        )
        assert.equal(
          reading.status,
          status,
          target.type + ' · ' + reading.summary + ' · expected ' + status,
        )
        for (const secret of [password, cacheKey, 'watch', '127.0.0.1', 'localhost'])
          assert.ok(!JSON.stringify(reading).includes(secret))
      }
    }
    await check('unknown')
    setDefaultCACertificates([readFileSync(path + '.crt')])
    await check(matches ? 'healthy' : 'unknown')
    if (matches) {
      await check('unknown', true)
      await check('healthy')
    }
    await Promise.all([stop(cache), stop(db)])
    await check('unknown')
    console.info(
      matches
        ? 'MySQL and Redis · minimal TLS permissions, CA trust, rejected credentials, recovery and outage passed'
        : 'MySQL and Redis · trusted certificates with incorrect DNS names rejected',
    )
  }
} finally {
  await lab.close()
}
