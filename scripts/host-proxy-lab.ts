import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import type { IncomingHttpHeaders } from 'node:http'
import { request } from 'node:https'
import { join } from 'node:path'
import type { localLab } from './local-lab.ts'
import { prepareHostProxy } from '../packages/contracts/host-proxy.ts'

type Input = Parameters<typeof prepareHostProxy>[0]
export const site = { release: 'shop', hostname: 'desk.corp.test', port: '4318' }
export function template(filename: string) {
  return readFileSync(new URL('../deploy/examples/host/' + filename, import.meta.url), 'utf8')
}

// Opt-in. No site files, privileged listeners, system service managers or external providers.
type Reply = { status: number; headers: IncomingHttpHeaders; body: string }
export type Visit = (
  path: string,
  options?: {
    headers?: Record<string, string>
    body?: string
    local?: boolean
    servername?: string
  },
) => Promise<Reply>
type Lab = ReturnType<typeof localLab>
export const origin = 'https://' + site.hostname

// Expand only the isolated lab's copy of the host routing policy.
export function labRoutes(proxy: Input['proxy'], port: number, second?: number) {
  const route = prepareHostProxy({ ...site, proxy, port: String(port) })
  if (second === undefined) return route
  assert.ok(Number.isInteger(second) && second >= 1024 && second <= 65535 && second !== port)
  const address = '127.0.0.1:' + port
  const alternate = '127.0.0.1:' + second
  if (proxy === 'nginx') {
    const directive = 'proxy_pass http://' + address + ';'
    assert.ok(route.content.includes(directive))
    const group = 'upstream vo_load { server ' + address + '; server ' + alternate + '; }\n'
    return {
      ...route,
      content: group + route.content.replaceAll(directive, 'proxy_pass http://vo_load;'),
    }
  }
  const server = (value: string) => '          - url: "http://' + value + '"'
  assert.ok(route.content.includes(server(address)))
  return {
    ...route,
    content: route.content.replace(server(address), server(address) + '\n' + server(alternate)),
  }
}

export async function startProxy(lab: Lab, proxy: Input['proxy'], port: number, second?: number) {
  const { host, scratch, env, save } = lab
  assert.match(scratch, /^\/[a-zA-Z0-9._/-]+$/)
  const opts = { cwd: scratch, env, stdio: 'pipe' } as const
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-sha256',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=' + site.hostname,
      '-addext',
      'subjectAltName=DNS:' + site.hostname,
      '-out',
      'fullchain.pem',
      '-keyout',
      'privkey.pem',
    ],
    opts,
  )
  const ca = readFileSync(join(scratch, 'fullchain.pem'))
  const listener = await lab.reserve()
  const isNginx = proxy === 'nginx'
  // Darwin does not bind 127.0.0.2 by default. Its second NGINX loopback listener uses ::1.
  const ipv6 = isNginx && process.platform === 'darwin'
  const { file, content } = labRoutes(proxy, port, second)
  const relocate = (value: string) =>
    value
      .replaceAll('/etc/vibeone/tls/shop/', scratch + '/')
      .replaceAll('/etc/' + proxy + '/vibeone', scratch + '/dynamic')
      .replaceAll('/run/nginx.pid', scratch + '/nginx.pid')
      .replaceAll('/dev/null', scratch + '/proxy.log')
      .replace(
        /listen 443 ssl( default_server)?;/g,
        (_, flag = '') =>
          `listen ${listener.socket} ssl${flag};` +
          (ipv6 ? `\n        listen [::1]:${listener.port} ssl${flag};` : ''),
      )
      .replace('address: ":443"', `address: "${listener.socket}"`)
  const temp = ['client_body', 'proxy', 'fastcgi', 'uwsgi', 'scgi'].map(
    (k) => k + '_temp_path ' + scratch + '/' + k + ';',
  )
  const main = isNginx ? 'nginx.conf' : 'traefik.yml'
  const config = relocate(template(main))
    .replace('http {', 'http {\n    ' + temp.join('\n    '))
    .replace('worker_processes auto;', 'worker_processes 1;')
  const dynamic = relocate(content)
  assert.ok(config.includes(listener.socket) && config.includes(scratch + '/dynamic'))
  assert.ok(!isNginx || dynamic.includes(listener.socket))
  assert.doesNotMatch(config + dynamic, /listen 443|address: ":443"|\/etc\/|\/run\/nginx/)
  mkdirSync(join(scratch, 'dynamic'))
  save('proxy.log', '')
  save('dynamic/' + file, dynamic)
  save(main, config)
  const path = join(scratch, main)
  const args = isNginx
    ? ['-e', 'stderr', '-p', scratch + '/', '-c', path]
    : ['--configFile=' + path]
  if (isNginx) execFileSync('nginx', [...args, '-t'], opts)
  await listener.release()
  let stderr = ''
  const child = await lab.launch(proxy, isNginx ? [...args, '-g', 'daemon off;'] : args, (s) => {
    stderr += s
  })
  const visit: Visit = (path, { headers, body, local = false, servername = site.hostname } = {}) =>
    new Promise((resolve, reject) => {
      const req = request(
        {
          hostname: local || !ipv6 ? host : '::1',
          localAddress: local || ipv6 ? undefined : '127.0.0.2',
          port: listener.port,
          ca,
          servername,
          rejectUnauthorized: true,
          agent: false,
          method: body === undefined ? 'GET' : 'POST',
          path,
          headers: {
            host: site.hostname,
            ...(body !== undefined
              ? {
                  'content-type': 'application/json',
                  'content-length': String(Buffer.byteLength(body)),
                }
              : {}),
            ...headers,
          },
          timeout: 5000,
        },
        (res) => {
          let response = ''
          res.setEncoding('utf8').on('data', (part) => {
            response += part
          })
          res.once('error', reject)
          res.once('end', () =>
            resolve({ status: res.statusCode!, headers: res.headers, body: response }),
          )
        },
      )
      req.once('error', reject)
      req.once('timeout', () => req.destroy(Error('Loopback HTTPS timeout')))
      req.end(body)
    })
  await lab.until(proxy + ' local HTTPS readiness', () =>
    visit('/readyz', { local: true }).then(
      (result) => result.status === 200,
      () => false,
    ),
  )
  return {
    visit,
    tls: { port: listener.port, servername: site.hostname, ca, rejectUnauthorized: true as const },
    async logs() {
      await lab.stop(child)
      return stderr + readFileSync(join(scratch, 'proxy.log'), 'utf8')
    },
  }
}
