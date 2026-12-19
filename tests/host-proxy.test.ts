import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { prepareHostProxy } from '../packages/contracts/host-proxy.ts'
import { blankInstall, prepareInstall } from '../packages/contracts/install-values.ts'

type Input = Parameters<typeof prepareHostProxy>[0]
const site = { release: 'shop', hostname: 'desk.corp.test', port: '4318' }
const profiles = ['nginx', 'traefik'] as const
function template(filename: string) {
  return readFileSync(new URL('../deploy/examples/host/' + filename, import.meta.url), 'utf8')
}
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
  for (const hostname of [site.hostname, 'a.b', 'api1.live-01.a2', longest]) {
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
    'if ($http_host != "desk.corp.test") { return 421; }',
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
