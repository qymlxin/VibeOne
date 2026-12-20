// Ephemeral Linux fixtures only. All names and files below belong to the active lab.
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { createServer, request, type RequestListener } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, rm, writeFile, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { hash, packBundle, stageBundle } from '../apps/deployer/runtime/bundles.ts'
import { invoke } from '../apps/deployer/runtime/platform.ts'
import { resolveHost, type Profile } from '../apps/deployer/runtime/profile.ts'
import { render } from '../apps/deployer/runtime/drivers.ts'
import { isGateway, isProcess, type RuntimeTarget } from '../packages/plugin-sdk/src/runtime.ts'

export async function until<T>(operation: () => Promise<T | undefined>, seconds = 25): Promise<T> {
  const end = Date.now() + seconds * 1000
  do {
    const value = await operation()
    if (value !== undefined) return value
    await delay(300)
  } while (Date.now() < end)
  throw Error('Timed out waiting for isolated service')
}
export async function server(handler: RequestListener) {
  const service = createServer(handler)
  service.listen(0, '127.0.0.1')
  await once(service, 'listening')
  const addr = service.address()
  assert.ok(addr && typeof addr !== 'string')
  return {
    port: addr.port,
    close: async () => {
      service.close()
      service.closeAllConnections()
      await once(service, 'close')
    },
  }
}
async function free() {
  const temp = await server((_, res) => res.end())
  await temp.close()
  return temp.port
}
export function sample(port: number, host: string, path: string, spoof?: 'canonical' | 'aliases') {
  return new Promise<{
    status?: number
    body: string
    marker: unknown
    route: unknown
    upstream: unknown
    forwarded: unknown
  }>((resolve, reject) => {
    const req = request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        headers: {
          host,
          ...(spoof ? { 'X-Forwarded-Prefix': ['/client', '/also-client'] } : {}),
          ...(spoof === 'aliases'
            ? {
                X_Forwarded_Prefix: '/client',
                'X-Forwarded_Prefix': '/client',
                'X_Forwarded-Prefix': '/client',
              }
            : {}),
        },
        agent: false,
        signal: AbortSignal.timeout(3000),
      },
      (res) => {
        let body = ''
        res.on('data', (chunk) => (body += chunk))
        res.on('end', () =>
          resolve({
            status: res.statusCode,
            body: body.trim(),
            marker: res.headers['x-vibeone-release'],
            route: res.headers['x-vibeone-route'],
            upstream: res.headers['x-lab-upstream'],
            forwarded: res.headers['x-lab-prefix'],
          }),
        )
      },
    )
    req.on('error', reject)
    req.end()
  })
}
export async function stop(proc: ChildProcess) {
  if (proc.exitCode !== null || proc.signalCode !== null) return
  const done = once(proc, 'exit')
  const force = setTimeout(() => proc.kill('SIGKILL'), 8000)
  proc.kill('SIGTERM')
  try {
    await done
  } finally {
    clearTimeout(force)
  }
}
type Cleanup = () => Promise<unknown>
export type Kind = RuntimeTarget['kind']
export async function laboratory(
  kind: Kind,
  workspace: string,
  images: { repository: string; before: string; after: string },
  test: (lab: {
    root: string
    profile: Profile
    port: number
    before: string
    after: string
    runtime: RuntimeTarget
  }) => Promise<void>,
  multi = false,
  strip = false,
) {
  const root = await mkdtemp(join(tmpdir(), 'vo-lab-'))
  const name = 'vo' + randomUUID().replaceAll('-', '').slice(0, 10)
  const cleanup: Cleanup[] = []
  const port = await free(),
    receiver = await free()
  const profile: Record<string, unknown> = { kind, name, port, probe: '/' }
  let { before, after } = images
  let failed = false
  try {
    if (isGateway(kind) || isProcess(kind)) {
      profile.home = root
      const source = join(root, 'src')
      await mkdir(join(source, 'routes'), { recursive: true })
      async function bundle(value: string, green: number) {
        const traffic = green
          ? [
              { pool: 'blue', weight: 100 - green },
              { pool: 'green', weight: green },
            ]
          : [{ pool: 'blue', weight: 100 }]
        const policy = multi
          ? {
              routes: [
                { prefix: '/orders/', traffic },
                { prefix: '/orders/admin/', traffic: [{ pool: 'green', weight: 100 }] },
                { prefix: '/billing/', traffic: [{ pool: green ? 'blue' : 'green', weight: 100 }] },
              ],
            }
          : { traffic }
        await writeFile(join(source, 'routes', name + '.json'), JSON.stringify(policy))
        const app =
          "const release='sha256:'+require('node:path').basename(__dirname);require('node:http').createServer((req,res)=>res.writeHead(200,{'x-vibeone-release':release}).end('" +
          value +
          "')).listen(" +
          port +
          ",'127.0.0.1')"
        await writeFile(join(source, 'app.cjs'), app)
        const layout = join(root, value)
        const digest = await packBundle(source, layout)
        await stageBundle(layout, join(root, 'releases'), digest)
        return digest
      }
      before = await bundle('old', 0)
      after = await bundle('new', 75)
      if (isProcess(kind)) {
        const launcher = join(root, 'launch.cjs')
        await writeFile(launcher, "require('./current/app.cjs')")
        await symlink('releases/' + before.slice(7), join(root, 'current'))
        if (kind === 'pm2') {
          process.env.PM2_HOME = join(root, 'pm2')
          cleanup.push(async () => {
            await invoke('pm2', ['kill'])
            delete process.env.PM2_HOME
          })
          await invoke('pm2', ['start', launcher, '--name', name, '--no-autorestart'], {
            seconds: 20,
          })
        } else if (kind === 'supervisor') {
          const socket = join(root, 'supervisor.sock')
          const text = '[supervisorctl]\nserverurl=unix://' + socket + '\n'
          const config = join(root, 'supervisorctl.conf')
          await writeFile(config, text)
          Object.assign(profile, { config, checksum: hash(text) })
          const manager = join(root, 'supervisord.conf')
          await writeFile(
            manager,
            [
              '[unix_http_server]',
              'file=' + socket,
              'chmod=0700',
              '[supervisord]',
              'logfile=' + join(root, 'supervisord.log'),
              'pidfile=' + join(root, 'supervisord.pid'),
              'childlogdir=' + root,
              '[rpcinterface:supervisor]',
              'supervisor.rpcinterface_factory=supervisor.rpcinterface:make_main_rpcinterface',
              '[program:' + name + ']',
              'directory=' + root,
              'command=' + process.execPath + ' ' + launcher,
              'autostart=true',
              'autorestart=unexpected',
              'stopasgroup=true',
              'killasgroup=true',
              'stopwaitsecs=4',
              '',
            ].join('\n'),
          )
          const supervisor = spawn('supervisord', ['-n', '-c', manager], {
            stdio: ['ignore', 'ignore', 'inherit'],
          })
          cleanup.push(() => stop(supervisor))
        } else {
          const child = spawn(
            'systemd-run',
            ['--user', '--quiet', '--unit=' + name, '--collect', process.execPath, launcher],
            { stdio: 'inherit' },
          )
          const [status] = await once(child, 'exit')
          assert.equal(status, 0)
          cleanup.push(() => invoke('systemctl', ['--user', 'stop', name + '.service']))
        }
      } else {
        const host = 'lab.example'
        const peers = []
        for (const pool of ['blue', 'green']) {
          const upstream = await server((req, res) => {
            const prefix = req.headers['x-forwarded-prefix']
            const aliases = ['x_forwarded_prefix', 'x-forwarded_prefix', 'x_forwarded-prefix']
            if (req.headers.host !== host || (!multi && !strip && req.url !== '/orders/'))
              res.writeHead(404).end()
            else if (
              strip &&
              (aliases.some((key) => req.headers[key] !== undefined) ||
                (prefix !== undefined &&
                  prefix !== '/orders' &&
                  !(multi && prefix === '/billing')) ||
                (req.url?.endsWith('/healthz') &&
                  !(req.url === '/healthz' && prefix) &&
                  !(multi && req.url === '/orders/admin/healthz' && !prefix)))
            )
              res.writeHead(422).end()
            else
              res
                .writeHead(200, {
                  'x-vibeone-release': 'upstream-must-not-win',
                  ...(multi || strip ? { 'x-vibeone-route': 'wrong' } : {}),
                  ...(strip
                    ? { 'x-lab-upstream': req.url!, 'x-lab-prefix': prefix ?? 'none' }
                    : {}),
                })
                .end(pool)
          })
          cleanup.push(upstream.close)
          peers.push({ pool, host: '127.0.0.1', port: upstream.port })
        }
        const folder = join(root, 'routes')
        await mkdir(folder)
        Object.assign(profile, {
          host,
          pools: peers,
          prefix: multi ? '/' : '/orders/',
          ...(strip ? { probe: '/healthz', ...(!multi ? { stripPrefix: true } : {}) } : {}),
          ...(multi
            ? {
                paths: [
                  {
                    prefix: '/orders/',
                    ...(strip ? { stripPrefix: true } : {}),
                    pools: ['blue', 'green'],
                  },
                  { prefix: '/orders/admin/', pools: ['green'] },
                  {
                    prefix: '/billing/',
                    ...(strip ? { stripPrefix: true } : {}),
                    pools: ['blue', 'green'],
                  },
                ],
              }
            : {}),
          file: join(
            folder,
            kind === 'nginx'
              ? 'orders.conf'
              : kind === 'caddy'
                ? 'orders.caddyfile'
                : kind === 'haproxy'
                  ? 'orders.cfg'
                  : 'orders.yaml',
          ),
        })
        if (kind === 'nginx') {
          const config = join(root, 'nginx.conf')
          const docroot = join(root, 'www')
          await mkdir(join(docroot, 'not-orders'), { recursive: true })
          await writeFile(join(docroot, 'not-orders', 'index.html'), 'not a managed location')
          const text = [
            'daemon off;',
            'error_log stderr;',
            'pid ' + root + '/nginx.pid;',
            'events {}',
            'http {',
            'root ' + docroot + ';',
            'access_log off;',
            ...['client_body', 'proxy', 'fastcgi', 'uwsgi', 'scgi'].map(
              (part) => part + '_temp_path ' + root + '/' + part + ';',
            ),
            'include ' + profile.file + ';',
            '}',
          ].join('\n')
          await writeFile(config, text)
          Object.assign(profile, { config, checksum: hash(text) })
        } else if (kind === 'traefik') profile.entryPoint = 'web'
      }
    } else {
      profile.repository = images.repository
      if (kind === 'compose') {
        const file = join(root, 'compose.yaml')
        const body = JSON.stringify({
          services: {
            [name]: {
              image: images.repository + '@' + before,
              ports: ['127.0.0.1:' + port + ':8080'],
              read_only: true,
              cap_drop: ['ALL'],
            },
          },
        })
        await writeFile(file, body)
        Object.assign(profile, {
          project: name,
          file,
          checksum: hash(body),
          override: join(root, 'version.yaml'),
        })
      } else if (kind === 'swarm') {
        assert.equal(
          await invoke('docker', [
            'info',
            '--format',
            '{{.Swarm.LocalNodeState}}/{{.Swarm.Nodes}}',
          ]),
          'active/1',
        )
        const id = await invoke('docker', [
          'service',
          'create',
          '--detach=true',
          '--no-resolve-image',
          '--name',
          name,
          '--replicas',
          '1',
          '--label',
          'io.vibeone.managed=' + name,
          '--publish',
          'mode=host,target=8080,published=' + port,
          '--update-monitor',
          '2s',
          '--stop-grace-period',
          '1s',
          images.repository + '@' + before,
        ])
        cleanup.push(() => invoke('docker', ['service', 'rm', id]))
        profile.serviceId = id
      } else profile.containerPort = 8080
    }
    const raw = {
      project: 'LAB',
      environment: 'test',
      package: 'orders',
      workspace,
      profile,
      port: receiver,
      rolloutSeconds: 30,
    }
    const { profile: p, spec } = resolveHost(raw)
    await writeFile(join(root, 'config.json'), JSON.stringify(raw))
    if ('pools' in p) {
      await writeFile(p.file, await render(p, spec, before))
      if (p.kind === 'haproxy') {
        const dir = join(process.env.XDG_RUNTIME_DIR!, 'systemd/user')
        await mkdir(dir, { recursive: true })
        const service = name + '.service',
          unit = join(dir, service)
        await writeFile(
          unit,
          [
            '[Unit]',
            'Description=Temporary VibeOne HAProxy laboratory',
            '[Service]',
            'Type=simple',
            'ExecStart=/usr/sbin/haproxy -W -db -f ' + p.file,
            'ExecReload=/usr/bin/kill -USR2 $MAINPID',
            'TimeoutStopSec=10',
            '',
          ].join('\n'),
          { flag: 'wx', mode: 0o600 },
        )
        cleanup.push(async () => {
          await rm(unit)
          await invoke('systemctl', ['--user', 'daemon-reload'])
        })
        await invoke('systemctl', ['--user', 'daemon-reload'])
        await invoke('systemctl', ['--user', 'start', service])
        cleanup.push(() => invoke('systemctl', ['--user', 'stop', service], { seconds: 15 }))
      } else {
        const gateway =
          p.kind === 'caddy'
            ? spawn('caddy', ['run', '--config', p.file, '--adapter', 'caddyfile'], {
                stdio: ['ignore', 'ignore', 'inherit'],
              })
            : p.kind === 'nginx'
              ? spawn('nginx', ['-c', p.config], { stdio: 'inherit' })
              : spawn(
                  'traefik',
                  [
                    '--global.checknewversion=false',
                    '--global.sendanonymoususage=false',
                    '--log.level=ERROR',
                    '--entrypoints.web.address=127.0.0.1:' + p.port,
                    '--providers.file.directory=' + join(root, 'routes'),
                    '--providers.file.watch=true',
                    '--providers.providersthrottleduration=200ms',
                  ],
                  { stdio: 'inherit' },
                )
        cleanup.push(() => stop(gateway))
      }
    } else if (p.kind === 'compose') {
      await writeFile(p.override, await render(p, spec, before))
      const base = [
        'compose',
        '--env-file',
        '/dev/null',
        '--project-name',
        name,
        '--file',
        p.file,
        '--file',
        p.override,
      ]
      cleanup.push(() => invoke('docker', [...base, 'down', '-t', '1']))
      await invoke('docker', [...base, 'up', '-d', '--no-build', '--pull', 'never'])
    } else if (p.kind === 'docker' || p.kind === 'podman') {
      const args = JSON.parse(await render(p, spec, before)) as string[]
      assert.equal(args.shift(), p.kind)
      await invoke(p.kind, args)
      cleanup.push(async () => {
        for (const suffix of ['', '-vo-previous', '-vo-next']) {
          const id = await invoke(p.kind, [
            'container',
            'ls',
            '-a',
            '--no-trunc',
            '--filter',
            'name=^/?' + name + suffix + '$',
            '--filter',
            'label=io.vibeone.profile=' + spec.runtime.profile,
            '--format',
            '{{.ID}}',
          ])
          if (/^[a-f0-9]{64}$/.test(id))
            await invoke(p.kind, ['container', 'rm', '-f', id], { seconds: 25 })
        }
      })
      await invoke(p.kind, ['start', p.name])
    }
    await test({ root, profile: p, port: receiver, before, after, runtime: spec.runtime })
  } finally {
    for (const fn of cleanup.reverse())
      await fn().catch(() => {
        failed = true
      })
    if (!failed) await rm(root, { recursive: true, force: true })
    else throw Error('Review lab resources in ' + root)
  }
}
