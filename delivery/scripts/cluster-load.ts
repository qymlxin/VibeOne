// Test harness only. The caller supplies a synthetic fixture, never a database endpoint.
import assert from 'node:assert/strict'
import { execFileSync, type ChildProcess } from 'node:child_process'
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Store } from '../apps/server/store.ts'
import { localLab } from './local-lab.ts'

type Settings = {
  clients: number
  cycles: number
  size: number
  tokens: string[]
  project: string
  key: string
  origin: string
}

// Reuse the exact SQLite seed builder. Only the resulting records go into the
// test database. Chunking keeps the 25,000-record fixture out of a JS string.
function fixture(root: string, seed: (store: Store) => void) {
  const store = new Store(join(root, 'seed.sqlite'))
  const csv = join(root, 'fixture.csv')
  try {
    seed(store)
    const rows = store.db.prepare(
      "SELECT project,id,body FROM records WHERE kind='requirement' ORDER BY rowid",
    )
    const fd = openSync(csv, 'wx', 0o600)
    try {
      let batch = ''
      for (const row of rows.iterate()) {
        batch +=
          [row.project, row.id, row.body]
            .map((v) => '"' + String(v).replaceAll('"', '""') + '"')
            .join(',') + '\n'
        if (batch.length >= 1024 * 1024) {
          writeFileSync(fd, batch)
          batch = ''
        }
      }
      if (batch) writeFileSync(fd, batch)
    } finally {
      closeSync(fd)
    }
  } finally {
    store.close()
  }
  return csv
}

function database() {
  const bin = process.env.PG_BIN
  if (bin) assert.ok(isAbsolute(bin), 'PG_BIN must be an absolute directory')
  // Keep socket paths short even when macOS provides a long TMPDIR.
  const dir = mkdtempSync('/tmp/vo-load-pg-')
  const data = join(dir, 'data')
  const env = { PATH: process.env.PATH, HOME: dir, LANG: 'C', LC_ALL: 'C' }
  const dsn = 'host=' + dir + ' port=5432 user=vo_load dbname=postgres sslmode=disable'
  const pg = (command: string, args: string[], fd?: number) =>
    execFileSync(bin ? join(bin, command) : command, args, {
      cwd: dir,
      env,
      encoding: 'utf8',
      stdio: [fd ?? 'ignore', 'pipe', 'pipe'],
      timeout: 120_000,
    }).trim()
  const sql = (statement: string, fd?: number) =>
    pg(
      'psql',
      [
        '-X',
        '-w',
        '-qAt',
        '-v',
        'ON_ERROR_STOP=1',
        '-h',
        dir,
        '-p',
        '5432',
        '-U',
        'vo_load',
        '-d',
        'postgres',
        '-c',
        statement,
      ],
      fd,
    )
  function start() {
    pg('pg_ctl', ['-D', data, '-w', '-t', '45', '-l', join(dir, 'server.log'), 'start'])
    assert.equal(sql('SHOW listen_addresses'), '')
    assert.equal(sql('SHOW unix_socket_directories'), dir)
    assert.equal(sql('SHOW data_checksums'), 'on')
  }
  function stop() {
    if (existsSync(join(data, 'postmaster.pid')))
      pg('pg_ctl', ['-D', data, '-w', '-t', '45', '-m', 'fast', 'stop'])
  }
  return {
    dsn,
    init() {
      pg('initdb', [
        '-D',
        data,
        '-U',
        'vo_load',
        '--no-locale',
        '-E',
        'UTF8',
        '--auth-local=trust',
        '--auth-host=reject',
        '--data-checksums',
      ])
      appendFileSync(
        join(data, 'postgresql.conf'),
        [
          '',
          "listen_addresses = ''",
          "unix_socket_directories = '" + dir + "'",
          'unix_socket_permissions = 0700',
          'port = 5432',
          '',
        ].join('\n'),
      )
      start()
    },
    load(csv: string) {
      const fd = openSync(csv, 'r')
      try {
        sql('COPY vo_requirements(project,id,body) FROM STDIN WITH (FORMAT csv)', fd)
      } finally {
        closeSync(fd)
      }
      sql(`INSERT INTO vo_audit(project,actor,name,type,subject,requirement,note,at)
        SELECT project,owner,owner,'requirement.create',id,id,title,updated::timestamptz FROM vo_requirements ORDER BY ordinal;
        INSERT INTO vo_counters(project,n) SELECT project,count(*) FROM vo_requirements GROUP BY project`)
      sql('VACUUM ANALYZE')
    },
    restart() {
      stop()
      pg('pg_checksums', ['--check', '-D', data])
      start()
    },
    verify({ clients, cycles, size }: Settings) {
      const counts = JSON.parse(
        sql(`SELECT json_build_object(
        'bytes', pg_database_size(current_database()),
        'requirements', (SELECT count(*) FROM vo_requirements),
        'audit', (SELECT count(*) FROM vo_audit),
        'tickets', (SELECT count(*) FROM vo_intake),
        'comments', (SELECT count(*) FROM vo_comments),
        'requests', (SELECT count(*) FROM vo_requests),
        'receipts', (SELECT count(*) FROM vo_requests r
          JOIN vo_comments c ON r.project=c.project AND r.result->>'id'=c.id AND r.result->>'requirement'=c.requirement
          JOIN vo_intake i ON r.project=i.project AND (i.body->>'externalId')::jsonb->>1=r.key
          WHERE c.body->>'text'='Synthetic '||r.key AND i.body->>'text'='Synthetic item '||r.key
            AND c.body->'actor'->>'id'=r.member))`),
      )
      const expected = 1 + clients * cycles
      assert.equal(counts.requirements, size)
      assert.equal(counts.audit, size + expected * 2)
      assert.equal(counts.tickets, expected)
      assert.equal(counts.comments, expected)
      assert.equal(counts.requests, expected)
      assert.equal(counts.receipts, expected)
      return counts
    },
    close() {
      stop()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

export async function startCluster(settings: Settings, seed: (store: Store) => void) {
  const db = database()
  const lab = localLab()
  const { scratch, env } = lab
  const binary = join(scratch, 'vibeone')
  const web = join(scratch, 'web')
  const processes: ChildProcess[] = []
  async function replicas() {
    const ports: number[] = []
    for (let n = 0; n < 2; n++) {
      let log = ''
      const child = await lab.launch(binary, ['serve'], (part) => {
        log = (log + part).slice(-1024)
      })
      processes.push(child)
      const listening = /VibeOne listening on 127\.0\.0\.1:([0-9]+)\r?\n/
      await lab.until('Go API listener', () => listening.test(log))
      const port = Number(log.match(listening)![1])
      execFileSync(binary, ['health'], {
        env: { ...env, VIBEONE_LISTEN: '127.0.0.1:' + port },
        stdio: 'pipe',
        timeout: 5000,
      })
      ports.push(port)
    }
    assert.notEqual(ports[0], ports[1])
    return ports
  }
  async function stopAPIs() {
    await Promise.all(processes.map(lab.stop))
    for (const proc of processes) assert.equal(proc.exitCode, 0, 'Go API failed to stop cleanly')
    processes.length = 0
  }
  async function close() {
    try {
      await lab.close()
    } finally {
      db.close()
    }
  }
  try {
    const { tokens, project, origin, key } = settings
    const users = tokens.map((_, i) => ({ id: 'user' + i, name: 'Example ' + i, key: 'USER_' + i }))
    const members = users.map(({ id }) => ({ id, roles: ['admin'] }))
    lab.save(
      'policy.json',
      JSON.stringify({
        users,
        projects: [{ id: project, name: 'Load', members, intakeKey: 'INTAKE' }],
      }),
    )
    mkdirSync(web)
    lab.save('web/index.html', '')
    Object.assign(
      env,
      {
        VIBEONE_DATABASE_URL: db.dsn,
        VIBEONE_WEB: web,
        VIBEONE_CONFIG: join(scratch, 'policy.json'),
        VIBEONE_LISTEN: '127.0.0.1:0',
        VIBEONE_ORIGIN: origin,
        INTAKE: key,
      },
      Object.fromEntries(users.map((user, i) => [user.key, tokens[i]])),
    )
    execFileSync('go', ['build', '-mod=readonly', '-o', binary, './cmd/vibeone'], {
      cwd: fileURLToPath(new URL('../services/delivery/', import.meta.url)),
      stdio: 'pipe',
      timeout: 180_000,
    })
    const csv = fixture(scratch, seed)
    db.init()
    execFileSync(binary, ['migrate'], { env, stdio: 'pipe', timeout: 30_000 })
    db.load(csv)
    return {
      ports: await replicas(),
      async verify(replay: (port: number) => Promise<void>) {
        await stopAPIs()
        db.restart()
        const restarted = await replicas()
        for (const port of restarted) await replay(port)
        const counts = db.verify(settings)
        await stopAPIs()
        return {
          cluster: true,
          server: {
            runtime: 'go',
            replicas: 2,
            database: 'postgresql',
            restartedReplicas: restarted.length,
            pageChecksums: 'ok',
          },
          ...counts,
          integrity: 'ok',
        }
      },
      close,
    }
  } catch (error) {
    await close()
    throw error
  }
}
