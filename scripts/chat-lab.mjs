// Process harness only. No HTTP or model transport is implemented here.
import { execFileSync, spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { stage } from '../apps/web/chat/stage.mjs'

const mode = process.argv[2] ?? 'verify'
if (!['verify', 'demo', 'load'].includes(mode)) throw Error('Use verify, demo or load')
const demo = mode === 'demo'
const types = demo
  ? [process.argv[3] ?? 'local']
  : mode === 'load' && process.env.CHAT_LAB_HOST
    ? [process.env.CHAT_LAB_HOST]
    : ['local', 'server']
const pg = process.env.PG_BIN
const launched = new Set()
const tmp = mkdtempSync(join(tmpdir(), 'vo-chat-'))
const config = join(tmp, 'host.json')
const web = join(tmp, 'web')
const credential = () => randomBytes(32).toString('hex')
const admin = credential(),
  viewer = credential(),
  node = credential()
const children = {
  PATH: process.env.PATH,
  CHAT_WEB: web,
  CHAT_CONFIG: config,
  CHAT_ALICE: admin,
  CHAT_VIEWER: viewer,
  ...(demo ? {} : { CHAT_NODE: node }),
}
const pgbin = (bin) => (pg ? join(pg, bin) : bin)
const pgDir = join(tmp, 'pg')
let running = false
const run = (cmd, args, options) => execFileSync(cmd, args, { stdio: 'inherit', ...options })
function startDatabase() {
  if (!/^[/A-Za-z0-9_.-]+$/.test(tmp) || tmp.length > 80)
    throw Error('Use a short, private TMPDIR path without spaces')
  run(
    pgbin('initdb'),
    [
      '-D',
      pgDir,
      '--username=vo',
      '--encoding=UTF8',
      '--no-locale',
      '--auth-local=trust',
      '--auth-host=reject',
    ],
    { stdio: 'pipe' },
  )
  run(pgbin('pg_ctl'), [
    '-D',
    pgDir,
    '-l',
    join(tmp, 'postgres.log'),
    '-o',
    "-c listen_addresses='' -k " + tmp + ' -p 5432',
    '-w',
    'start',
  ])
  running = true
  children.CHAT_DATABASE_URL = 'host=' + tmp + ' port=5432 dbname=postgres user=vo sslmode=disable'
}
async function freePort() {
  const socket = createServer()
  socket.listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const { port } = socket.address()
  const done = once(socket, 'close')
  socket.close()
  await done
  return port
}
async function start(bin, at) {
  const listen = at ? new URL(at).host : '127.0.0.1:' + (await freePort())
  const origin = 'http://' + listen
  const child = spawn(bin, [], {
    env: {
      ...children,
      CHAT_DB: join(tmp, 'chat.sqlite'),
      CHAT_LISTEN: listen,
      CHAT_ORIGIN: origin,
    },
    stdio: 'inherit',
  })
  child.on('exit', () => launched.delete(child))
  launched.add(child)
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null || child.signalCode) throw Error('Host stopped during startup')
    try {
      if ((await fetch(origin + '/healthz', { signal: AbortSignal.timeout(500) })).ok) return origin
    } catch {}
    await delay(60)
  }
  throw Error('Host startup timed out')
}
async function stop() {
  await Promise.all(
    Array.from(launched, async (child) => {
      const done = once(child, 'exit')
      child.kill('SIGTERM')
      const kill = setTimeout(() => child.kill('SIGKILL'), 4000)
      try {
        await done
      } finally {
        clearTimeout(kill)
      }
    }),
  )
}
const shutdown = new AbortController()
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, () => {
    shutdown.abort()
    for (const child of launched) child.kill('SIGTERM')
  })
try {
  writeFileSync(
    config,
    JSON.stringify({
      users: [
        { id: 'alice', name: '小林', key: 'CHAT_ALICE' },
        { id: 'viewer', name: '只读', key: 'CHAT_VIEWER' },
      ],
      projects: [
        {
          id: 'VO',
          name: 'VibeOne',
          members: [
            { id: 'alice', role: 'admin' },
            { id: 'viewer', role: 'viewer' },
          ],
          ...(demo ? {} : { runnerKey: 'CHAT_NODE' }),
        },
        { id: 'TEST', name: '实验空间', members: [{ id: 'alice', role: 'admin' }] },
      ],
    }),
    { mode: 0o600 },
  )
  if (mode === 'verify') await (await import('./chat-records.mjs')).verifyRecords()
  cpSync('apps/web/chat/dist', web, { recursive: true })
  for (const kind of types) {
    if (shutdown.signal.aborted) break
    const local = kind === 'local'
    const optimized = mode === 'load'
    const bin = local
      ? resolve('crates/local-host/target', optimized ? 'release' : 'debug', 'vibeone-local')
      : join(tmp, 'chat-host')
    if (local) {
      run(
        'cargo',
        ['build', '--locked', ...(optimized ? ['--release'] : []), '--target-dir', 'target'],
        { cwd: 'crates/local-host' },
      )
    } else if (kind === 'server') {
      run('go', ['build', '-mod=readonly', '-o', bin, './cmd/chat-host'], { cwd: 'services/chat' })
      startDatabase()
    } else throw Error('Unknown Host')
    await stage(
      [
        'examples/chat-plugins/notify',
        'examples/chat-plugins/brief',
        'examples/chat-plugins/excerpt',
        'examples/chat-plugins/references',
        'examples/chat-plugins/insights',
        'examples/chat-plugins/journal',
        'examples/chat-plugins/board',
        'examples/chat-plugins/diagnostics',
      ],
      'VO',
      web,
    )
    const origin = await start(bin),
      peer = local || demo ? origin : await start(bin)
    if (demo) {
      const file = join(tmp, 'access.key')
      writeFileSync(file, admin + '\n', { mode: 0o600 })
      console.log(
        'VibeOne ' +
          kind +
          ' demo  ' +
          origin +
          '\nPersonal demo key / 临时访问密钥文件  ' +
          file +
          '\nNo execution node. Ctrl+C deletes this disposable demo. / 无执行节点，退出后删除临时数据。',
      )
      if (!shutdown.signal.aborted)
        await Promise.race([
          once(shutdown.signal, 'abort'),
          ...Array.from(launched, (c) => once(c, 'exit')),
        ])
    } else {
      const env = { origin, peer, kind, admin, viewer, node, web, tmp }
      if (mode === 'load') {
        const { verifyLoad } = await import('./chat-load.mjs')
        const restart = async () => {
          await stop()
          await start(bin, origin)
          if (peer !== origin) await start(bin, peer)
        }
        const results = await verifyLoad({ ...env, restart })
        console.log(JSON.stringify(results, null, 2))
        if (
          Object.values(results.report).some((row) =>
            Object.values(row).some((wave) => wave.errors),
          )
        )
          throw Error('Read workload did not complete cleanly')
      } else {
        const { verifyContract } = await import('./chat-contract.mjs')
        const { verifyNode } = await import('./chat-node-contract.mjs')
        const { verifyBrowser } = await import('./chat-browser.mjs')
        await verifyContract(env)
        console.log(kind, 'HTTP contract passed')
        await verifyNode(env)
        await (await import('./chat-node-options.mjs')).verifyNodeOptions(env)
        console.log(kind, 'SDK doubles passed')
        await (await import('./chat-inbox.mjs')).verifyInbox(env)
        await (await import('./chat-window.mjs')).verifyWindow(env)
        await (await import('./chat-lookup.mjs')).verifyLookup(env)
        await (await import('./chat-teams.mjs')).verifyTeams(env)
        await (await import('./chat-shelf.mjs')).verifyShelf(env)
        await (await import('./chat-insights.mjs')).verifyInsights(env)
        await (await import('./chat-navigation.mjs')).verifyNavigation(env)
        await (await import('./chat-journal.mjs')).verifyJournal(env)
        await (await import('./chat-board.mjs')).verifyBoard(env)
        await (await import('./chat-diagnostics.mjs')).verifyDiagnostics(env)
        await (await import('./chat-tabs.mjs')).verifyTabs(env)
        await (await import('./chat-retention.mjs')).verifyRetention(env)
        await (await import('./chat-reference.mjs')).verifyReference(env)
        await (await import('./chat-recovery.mjs')).verifyRecovery(env)
        await (await import('./chat-activity.mjs')).verifyActivity(env)
        await (await import('./chat-input-options.mjs')).verifyInputOptions(env)
        await (await import('./chat-startup.mjs')).verifyStartup(env)
        await (await import('./chat-project-pins.mjs')).verifyProjectPins(env)
        await (await import('./chat-organization.mjs')).verifyOrganization(env)
        await (await import('./chat-resize.mjs')).verifyResize(env)
        await (await import('./chat-handoff.mjs')).verifyHandoff(env)
        await (await import('./chat-shortcuts.mjs')).verifyShortcuts(env)
        await (await import('./chat-folders.mjs')).verifyFolders(env)
        await (await import('./chat-overview.mjs')).verifyOverview(env)
        await (await import('./chat-excerpts.mjs')).verifyExcerpts(env)
        await (await import('./chat-code-reading.mjs')).verifyCodeReading(env)
        await (await import('./chat-node-setup.mjs')).verifyNodeSetup(env)
        await verifyBrowser(env)
        const { verifyLibrary } = await import('./chat-library.mjs')
        await verifyLibrary(env)
        const { verifyWorkbenchUI } = await import('./chat-workbench-browser.mjs')
        await verifyWorkbenchUI(env)
        const { verifyDevices } = await import('./chat-devices.mjs')
        await verifyDevices(env)
        const { verifyProjects } = await import('./chat-projects.mjs')
        await verifyProjects(env)
        await (await import('./chat-requirements.mjs')).verifyRequirements(env)
        console.log(kind, 'browser passed')
      }
    }
    await stop()
  }
  if (shutdown.signal.aborted && !demo) process.exitCode = 1
} finally {
  await stop()
  if (running) run(pgbin('pg_ctl'), ['-D', pgDir, '-m', 'fast', '-w', 'stop'])
  rmSync(tmp, { force: true, recursive: true })
}
