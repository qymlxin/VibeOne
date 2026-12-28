// An isolated PostgreSQL socket and one Go process. Never use company credentials or data.
import { randomBytes } from 'node:crypto'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const pg = (name) => (process.env.PG_BIN ? join(process.env.PG_BIN, name) : name)

async function listenPort() {
  const socket = createServer()
  socket.listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  const closed = once(socket, 'close')
  socket.close()
  await closed
  return port
}

export async function withLab(check, { review = false } = {}) {
  const dir = mkdtempSync('/tmp/vibeone-web-')
  const bin = join(dir, 'vibeone')
  const data = join(dir, 'data')
  const policy = join(dir, 'project.json')
  const roles = [
    ['PM', '陈雨', 'product'],
    ['DEV', '吴敏', 'developer'],
    ['QA', '李扬', 'reviewer'],
    ['OPS', '周璐', 'operator'],
    ['ADM', '陆远', 'admin'],
    ['READ', '许颂', 'viewer'],
    ['ADMIN', '林欢', 'admin'],
  ]
  const users = roles.map(([id, name]) => ({ id, name, key: 'VO_' + id }))
  const keys = Object.fromEntries(users.map((user) => [user.key, randomBytes(32).toString('hex')]))
  const members = roles.map(([id, , role]) => ({ id, roles: [role] }))
  const projects = [
    { id: 'VO', name: '交付研发组', members },
    { id: 'OPS', name: '项目运维', members: members.filter((m) => m.id === 'ADM') },
  ]
  if (review) {
    keys.VO_RUNNER = randomBytes(32).toString('hex')
    projects[0].runner = { key: 'VO_RUNNER', engines: ['codex', 'claude'], dailyLimit: 3 }
  }
  let running = false,
    service
  try {
    writeFileSync(policy, JSON.stringify({ users, projects }), { mode: 0o600 })
    execFileSync('go', ['build', '-o', bin, './cmd/vibeone'], {
      cwd: join(root, 'services/delivery'),
    })
    execFileSync(pg('initdb'), [
      '-D',
      data,
      '--username=vibeone',
      '--encoding=UTF8',
      '--no-locale',
      '--auth-local=trust',
      '--auth-host=reject',
    ])
    execFileSync(pg('pg_ctl'), [
      '-D',
      data,
      '-l',
      join(dir, 'pg.log'),
      '-o',
      "-c listen_addresses='' -k " + dir,
      '-w',
      'start',
    ])
    running = true
    const port = await listenPort()
    const origin = 'http://127.0.0.1:' + port
    const env = {
      ...keys,
      VIBEONE_ORIGIN: origin,
      VIBEONE_CONFIG: policy,
      VIBEONE_WEB: join(root, 'apps/web/cluster/dist'),
      VIBEONE_LISTEN: '127.0.0.1:' + port,
      VIBEONE_DATABASE_URL: 'host=' + dir + ' user=vibeone dbname=postgres sslmode=disable',
    }
    execFileSync(bin, ['migrate'], { env })
    service = spawn(bin, ['serve'], { env, stdio: ['ignore', 'ignore', 'inherit'] })
    for (let i = 0; i < 100; i++) {
      if (service.exitCode !== null || service.signalCode) throw Error('API process exited')
      if (
        (
          await fetch(origin + '/readyz', {
            redirect: 'error',
            signal: AbortSignal.timeout(2000),
          }).catch(() => null)
        )?.ok
      ) {
        return await check({ origin, env, keys, bin })
      }
      await delay(70)
    }
    throw Error('Go API did not become ready')
  } finally {
    if (service && service.exitCode === null && !service.signalCode) {
      const stopped = once(service, 'exit')
      service.kill('SIGTERM')
      await stopped
    }
    if (running) execFileSync(pg('pg_ctl'), ['-D', data, '-w', '-m', 'fast', 'stop'])
    rmSync(dir, { recursive: true, force: true })
  }
}
