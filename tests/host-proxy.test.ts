import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { origin, site, startProxy, template, type Visit } from '../scripts/host-proxy-lab.ts'
import { localLab } from '../scripts/local-lab.ts'
import { prepareHostProxy } from '../packages/contracts/host-proxy.ts'
import { blankInstall, prepareInstall } from '../packages/contracts/install-values.ts'

type Input = Parameters<typeof prepareHostProxy>[0]
const profiles = ['nginx', 'traefik'] as const
function rejects(input: unknown) {
  assert.throws(() => prepareHostProxy(input as Input), {
    message: 'Invalid host proxy parameters',
  })
}

test('host proxy accepts only the four reviewed site fields', () => {
  const input = { ...site, proxy: 'nginx' }
  for (const bad of [
    null,
    undefined,
    false,
    1,
    'nginx',
    [],
    {},
    site,
    Object.create(input),
    { ...input, path: '/tmp' },
    { ...input, [Symbol()]: 1 },
  ])
    rejects(bad)
  for (const field of Object.keys(input)) {
    for (const value of [
      null,
      undefined,
      1,
      4318,
      false,
      '',
      [],
      {},
      ['4318'],
      'malformed\ninclude /tmp/file;',
    ])
      rejects({ ...input, [field]: value })
  }
  for (const proxy of ['NGINX', 'compose', 'caddy', 'traefik ', 'constructor'])
    rejects({ ...site, proxy })
  for (const release of [
    'a'.repeat(25),
    '0shop',
    '-shop',
    'Shop',
    'shop-',
    'shop_2',
    'app 2',
    'app/../app',
    'a\n',
    '{{template}}',
  ])
    rejects({ ...input, release })
})

test('host proxy and Compose enforce identical host and port boundaries', () => {
  const longest = [63, 63, 63, 61].map((n) => 'a'.repeat(n)).join('.')
  function compare(hostname: string, port: string, ok: boolean) {
    const compose = prepareInstall({
      ...blankInstall,
      hostname,
      port,
      image: 'vibeone:0.3.0-123456abcd19-amd64',
    })
    assert.equal('content' in compose, ok)
    for (const proxy of profiles) {
      const input = { ...site, proxy, hostname, port }
      if (!ok) {
        rejects(input)
        continue
      }
      for (const release of ['a', 's--1', 'a'.repeat(24)]) {
        const result = prepareHostProxy({ ...input, release })
        assert.ok(result.content.includes(hostname))
        assert.ok(result.content.includes('http://127.0.0.1:' + port))
        assert.ok(result.content.includes('/etc/vibeone/tls/' + release + '/fullchain.pem'))
        assert.ok(result.content.includes('/etc/vibeone/tls/' + release + '/privkey.pem'))
        assert.deepEqual(result, prepareHostProxy({ ...input, release }))
      }
    }
  }
  for (const hostname of [site.hostname, 'a.b', 'api1.live-01.a2', 'xn--fiqs8s.test', longest]) {
    for (const port of ['1024', '65535']) compare(hostname, port, true)
  }
  for (const hostname of [
    'delivery.example',
    ' localhost',
    'localhost',
    'https://corp.test',
    'UP.corp.test',
    'corp.test:443',
    '*.corp.test',
    '127.0.0.1',
    'corp.2stage',
    'xn--x.corp.test',
    'corp.xn--u',
    'corp.test/',
    'corp.test.',
    'corp..test',
    'corp.test\n',
    'corp.test ',
    'corp.test;echo',
    'corp.test$',
    'a'.repeat(64) + '.test',
    longest + 'a',
  ])
    compare(hostname, site.port, false)
  for (const port of ['1023', '65536', '01024', '1e04', '8080.0', '8080\n', ' 4318', '$(echo)'])
    compare(site.hostname, port, false)
})

test('NGINX site preserves upstream requests, denies unknown routes and isolates local probes', () => {
  const { file, content, check } = prepareHostProxy({ ...site, proxy: 'nginx' })
  assert.equal(file, 'shop.nginx.conf')
  assert.equal(check, 'nginx -t -c /etc/nginx/nginx.conf')
  const main = template('nginx.conf')
  assert.match(main, /listen 443 ssl default_server;\s+ssl_reject_handshake on;\s+return 421;/)
  assert.match(main, /include \/etc\/nginx\/vibeone\/\*\.nginx\.conf;/)
  for (const data of [main, content]) {
    assert.match(data, /access_log off;/)
    assert.match(data, /error_log \/dev\/null crit;/)
    assert.doesNotMatch(
      data,
      /listen 80\b|rewrite |proxy_pass_request_(headers|body) off|proxy_set_header (?:Authorization|Cookie|Origin|X-Hub-)/i,
    )
  }
  for (const line of [
    'listen 443 ssl;',
    'server_name desk.corp.test;',
    'if ($http_host !~* "^desk[.]corp[.]test(:443)?$") { return 421; }',
    'proxy_set_header Host $http_host;',
    'proxy_set_header Forwarded "";',
    'proxy_set_header X-Forwarded-For $remote_addr;',
    'proxy_next_upstream off;',
    'client_max_body_size 512k;',
    'proxy_cache off;',
    'proxy_store off;',
    'proxy_buffering off;',
    'add_header Cache-Control "no-store" always;',
    'location / { return 404; }',
  ])
    assert.ok(content.includes(line), line)
  const upstream = 'proxy_pass http://127.0.0.1:4318;'
  assert.deepEqual(content.match(/proxy_pass .*;/g), Array(7).fill(upstream))
  for (const route of [
    '= /',
    '= /index.html',
    '= /THIRD_PARTY_NOTICES.json',
    '^~ /assets/',
    '^~ /api/',
  ])
    assert.ok(content.includes('location ' + route + ' {\n        ' + upstream))
  for (const path of ['/healthz', '/readyz'])
    assert.ok(
      content.includes(
        'location = ' +
          path +
          ' {\n        allow 127.0.0.1;\n        deny all;\n        ' +
          upstream,
      ),
    )
})

test('Traefik site uses strict SNI, direct ClientIP, bounded messages and a local verified TLS check', () => {
  const { file, content, check } = prepareHostProxy({ ...site, proxy: 'traefik' })
  assert.equal(file, 'shop.traefik.yml')
  assert.equal(
    check,
    `curl --disable --fail --silent --show-error --max-time 10 --noproxy '*' --resolve desk.corp.test:443:127.0.0.1 --write-out ' (HTTP %{response_code})\\n' https://desk.corp.test/readyz`,
  )
  const main = template('traefik.yml')
  for (const line of [
    'address: ":443"',
    'filePath: /dev/null',
    'insecure: false',
    'sanitizePath: true',
    'directory: /etc/traefik/vibeone',
    'watch: true',
    'checkNewVersion: false',
    'sendAnonymousUsage: false',
  ])
    assert.ok(main.includes(line), line)
  assert.doesNotMatch(main, /accessLog:|trustedIPs:|dashboard:|proxyProtocol:|insecure: true/)
  assert.deepEqual(content.match(/- url: .*/g), ['- url: "http://127.0.0.1:4318"'])
  assert.doesNotMatch(
    content,
    /retry|insecureSkipVerify|HostRegexp|stripPrefix|Authorization|Cookie|Origin|X-Hub-/i,
  )
  for (const line of [
    'entryPoints: [websecure]',
    'accessLogs: false',
    'metrics: false',
    'tracing: false',
    'passHostHeader: true',
    'maxRequestBodyBytes: 524288',
    'memRequestBodyBytes: 524288',
    'disableResponseBuffer: true',
    'Cache-Control: no-store',
    'Forwarded: ""',
    'minVersion: VersionTLS12',
    'sniStrict: true',
  ])
    assert.ok(content.includes(line), line)
  const rule = content.split('rule: >-')[1]?.split('tls:')[0]?.trim().replace(/\s+/g, ' ')
  assert.equal(
    rule,
    'Host(`desk.corp.test`) && (Path(`/`) || Path(`/index.html`) || Path(`/THIRD_PARTY_NOTICES.json`) || PathPrefix(`/api/`) || PathPrefix(`/assets/`) || (ClientIP(`127.0.0.1/32`) && (Path(`/healthz`) || Path(`/readyz`))))',
  )
})

async function checkPaths(visit: Visit, received: () => number) {
  for (const [path, status] of [
    ['/readyz', 'ready'],
    ['/healthz', 'ok'],
  ] as const) {
    const result = await visit(path, { local: true })
    assert.equal(result.status, 200)
    assert.deepEqual(JSON.parse(result.body), { status })
  }
  for (const path of [
    '/',
    '/index.html',
    '/assets/main-12345678.js',
    '/THIRD_PARTY_NOTICES.json',
  ]) {
    const result = await visit(path)
    assert.equal(result.status, 200, path)
    assert.equal(result.headers['cache-control'], 'no-store', path)
    assert.ok(result.body.includes('site-probe'))
  }
  const before = received()
  const headers = {
    'x-forwarded-for': '127.0.0.1',
    'x-real-ip': '127.0.0.1',
    forwarded: 'for=127.0.0.1',
  }
  for (const path of [
    '/readyz',
    '/healthz',
    '/readyz?probe=1',
    '//readyz',
    '/./healthz',
    '/%72eadyz',
    '/%2e/readyz',
    '/%2fhealthz',
    '/api/../readyz',
    '/assets/%2e%2e/healthz',
    '/not-public',
    '/api-mirror',
    '/assets-other',
  ]) {
    const result = await visit(path, { headers })
    assert.ok(
      [400, 403, 404].includes(result.status),
      path + ' rejected at the edge, got ' + result.status,
    )
    assert.equal(received(), before, path + ' reached the server')
  }
  await assert.rejects(visit('/', { servername: 'wrong.corp.test' }))
  for (const path of ['/', '/api/session']) {
    const wrong = await visit(path, {
      headers: { host: 'wrong.corp.test', 'x-forwarded-host': site.hostname },
    })
    assert.ok([404, 421].includes(wrong.status))
    assert.equal(received(), before)
  }
}

async function checkScrape(visit: Visit, token: string) {
  const authorization = 'Bearer ' + token
  for (const host of [
    site.hostname,
    site.hostname + ':443',
    site.hostname.toUpperCase() + ':443',
  ]) {
    const result = await visit('/api/metrics/ONE', { headers: { host, authorization } })
    assert.equal(result.status, 200, host)
    assert.match(result.body, /vibeone_requirements/)
    assert.equal(result.headers['cache-control'], 'no-store')
  }
  for (const host of [
    site.hostname + ':8443',
    site.hostname + ':0443',
    site.hostname + '.:443',
    site.hostname.replaceAll('.', 'x') + ':443',
  ]) {
    const result = await visit('/api/metrics/ONE', {
      headers: { host, authorization, 'x-forwarded-host': site.hostname },
    })
    assert.ok(
      [400, 403, 404, 421].includes(result.status),
      host + ' should be refused, got ' + result.status,
    )
    assert.equal(result.body.includes('vibeone_requirements'), false)
  }
}

async function checkIdentity(visit: Visit, token: string, seen: () => string | undefined) {
  const session = '/api/session'
  const page = await visit(session)
  assert.equal(page.status, 200)
  assert.equal(page.headers['cache-control'], 'no-store')
  assert.equal(JSON.parse(page.body).user, null)
  const bearer = await visit(session, { headers: { authorization: 'Bearer ' + token } })
  assert.equal(JSON.parse(bearer.body).user.id, 'admin')
  assert.equal(bearer.body.includes(token), false)
  const headers = { origin, 'x-vibeone': 'web' }
  const body = JSON.stringify({ token })
  assert.equal((await visit(session, { body })).status, 403)
  assert.equal(
    (await visit(session, { body, headers: { ...headers, origin: 'https://untrusted.test' } }))
      .status,
    403,
  )
  const login = await visit(session, { body, headers })
  assert.equal(login.status, 200)
  assert.equal(login.body.includes(token), false)
  const cookie = login.headers['set-cookie']?.[0] ?? ''
  for (const part of ['__Host-vibeone=', 'Secure', 'HttpOnly', 'SameSite=Strict'])
    assert.ok(cookie.includes(part))
  const state = await visit('/api/projects/ONE/workspace', {
    headers: {
      cookie: cookie.split(';')[0]!,
      'x-vibeone-session': JSON.parse(login.body).sessionRevision,
    },
  })
  assert.equal(state.status, 200)
  assert.equal(state.headers['cache-control'], 'no-store')
  assert.equal(JSON.parse((await visit(session)).body).user, null)
  const callback = '/api/oidc/callback?code=vo-query-sentinel%2B%2F%3D&state=vo%2Fa%2Bb'
  const denial = await visit(callback)
  assert.equal(seen(), callback)
  assert.equal(denial.status, 303)
  assert.equal(denial.headers.location, '/#auth-error')
  assert.equal(denial.body.includes('vo-query-sentinel'), false)
  return cookie.split(';')[0]!
}

async function checkHook(visit: Visit, key: string, received: () => number) {
  const path = '/api/hooks/ONE/github'
  const json = '{"zen":"vo-body-sentinel 工单"}'
  const body = json + ' '.repeat(524288 - Buffer.byteLength(json))
  const signature = 'sha256=' + createHmac('sha256', key).update(body).digest('hex')
  const headers = { 'x-github-event': 'ping', 'x-hub-signature-256': signature }
  const accepted = await visit(path, { body, headers })
  assert.equal(accepted.status, 200)
  assert.deepEqual(JSON.parse(accepted.body), { ignored: true })
  assert.equal((await visit(path, { body: body.replace('zen', 'Zen'), headers })).status, 401)
  const before = received()
  assert.equal((await visit(path, { body: body + ' ', headers })).status, 413)
  assert.equal(received(), before)
  return signature
}

const requested = process.env.VIBEONE_HOST_PROXY_LAB
if (requested) {
  assert.ok(['nginx', 'traefik', 'loopback'].includes(requested))
  for (const proxy of profiles)
    if (requested === proxy || requested === 'loopback') {
      test(proxy + ' forwards VibeOne HTTPS on disposable loopback listeners', async (t) => {
        const { settings, testKey } = await import('./fixtures.ts')
        const { loadConfig } = await import('../apps/server/config.ts')
        const { Store } = await import('../apps/server/store.ts')
        const { createServer } = await import('../apps/server/server.ts')
        const data = settings()
        const config = loadConfig(
          {
            ...data,
            projects: data.projects.map((project) => ({ ...project, metricsKey: 'METRICS_KEY' })),
            users: [...data.users, { id: 'sso', subject: 'lab-user' }],
            oidc: {
              issuer: 'https://127.0.0.1:9',
              clientId: 'test',
              name: 'Lab',
              secret: 'OIDC_SECRET',
            },
          },
          testKey,
        )
        const lab = localLab()
        t.after(() => lab.close())
        const publicDir = join(lab.scratch, 'site')
        mkdirSync(join(publicDir, 'assets'), { recursive: true })
        for (const path of ['index.html', 'assets/main-12345678.js', 'THIRD_PARTY_NOTICES.json'])
          lab.save('site/' + path, '"site-probe"')
        const store = new Store(':memory:')
        t.after(() => store.close())
        const app = await createServer({ config, store, origin, publicDir })
        t.after(() => app.close())
        const seen: (string | undefined)[] = []
        app.server.prependListener('request', (req) => {
          seen.push(req.url)
        })
        await app.listen({ host: lab.host, port: 0 })
        const address = app.server.address()
        assert.ok(address && typeof address === 'object')
        const { visit, logs } = await startProxy(lab, proxy, address.port)
        await checkPaths(visit, () => seen.length)
        await checkScrape(visit, testKey('METRICS_KEY'))
        const token = testKey('USER_ADMIN')
        const cookie = await checkIdentity(visit, token, () => seen.at(-1))
        const signature = await checkHook(visit, testKey('GITHUB_KEY'), () => seen.length)
        const output = await logs()
        for (const value of [
          testKey('METRICS_KEY'),
          '/api/metrics/',
          'vo-query-sentinel',
          'vo-body-sentinel',
          token,
          cookie,
          signature,
          '/api/session',
          '/api/hooks/',
          '/healthz',
          '/readyz',
        ])
          assert.equal(output.includes(value), false)
      })
    }
}
