import { dnsName } from './images.ts'
import type { Output } from './install-values.ts'

const files = ['/', '/index.html', '/THIRD_PARTY_NOTICES.json']
const prefixes = ['/api/', '/assets/']
const probes = ['/healthz', '/readyz']

function nginx(release: string, hostname: string, backend: string, tls: string): Output {
  function location(match: string, local = false) {
    return `    location ${match} {
${local ? '        allow 127.0.0.1;\n        deny all;\n' : ''}        proxy_pass ${backend};
    }`
  }
  const locations = [
    ...files.map((path) => location('= ' + path)),
    ...prefixes.map((path) => location('^~ ' + path)),
    ...probes.map((path) => location('= ' + path, true)),
  ]
  return {
    file: release + '.nginx.conf',
    check: 'nginx -t -c /etc/nginx/nginx.conf',
    content: `server {
    listen 443 ssl;
    server_name ${hostname};
    ssl_certificate ${tls}/fullchain.pem;
    ssl_certificate_key ${tls}/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    if ($http_host !~* "^${hostname.replaceAll('.', '[.]')}(:443)?$") { return 421; }

    access_log off;
    error_log /dev/null crit;
    server_tokens off;
    client_max_body_size 512k;
    client_body_buffer_size 640k;
    proxy_request_buffering on;
    proxy_buffering off;
    proxy_cache off;
    proxy_store off;
    proxy_hide_header Cache-Control;
    add_header Cache-Control "no-store" always;
    proxy_connect_timeout 5s;
    proxy_read_timeout 120s;
    proxy_send_timeout 120s;
    proxy_redirect off;
    proxy_next_upstream off;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header Connection "";
    proxy_set_header Forwarded "";
    proxy_set_header X-Forwarded-Prefix "";
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Host $http_host;
    proxy_set_header X-Forwarded-Port 443;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header X-Real-IP $remote_addr;

${locations.join('\n')}
    location / { return 404; }
}
`,
  }
}

function traefik(release: string, hostname: string, backend: string, tls: string): Output {
  const name = 'vibeone-' + release
  const match = (path: string) => 'Path(`' + path + '`)'
  const rules = [
    ...files.map(match),
    ...prefixes.map((path) => 'PathPrefix(`' + path + '`)'),
    '(ClientIP(`127.0.0.1/32`) && (' + probes.map(match).join(' || ') + '))',
  ]
  return {
    file: release + '.traefik.yml',
    // Traefik's CLI provides no offline validation of the resolved file provider.
    check: `curl --disable --fail --silent --show-error --max-time 10 --noproxy '*' --resolve ${hostname}:443:127.0.0.1 --write-out ' (HTTP %{response_code})\\n' https://${hostname}/readyz`,
    content: `http:
  routers:
    ${name}:
      entryPoints: [websecure]
      rule: >-
        Host(\`${hostname}\`) &&
        (${rules.join(' ||\n        ')})
      tls: {}
      service: ${name}
      middlewares: [${name}-headers, ${name}-limit]
      observability:
        accessLogs: false
        metrics: false
        tracing: false
  middlewares:
    ${name}-headers:
      headers:
        customRequestHeaders:
          Forwarded: ""
          X-Forwarded-Prefix: ""
        customResponseHeaders:
          Cache-Control: no-store
    ${name}-limit:
      buffering:
        maxRequestBodyBytes: 524288
        memRequestBodyBytes: 524288
        disableResponseBuffer: true
  services:
    ${name}:
      loadBalancer:
        passHostHeader: true
        servers:
          - url: "${backend}"
tls:
  options:
    default:
      minVersion: VersionTLS12
      sniStrict: true
  certificates:
    - certFile: ${tls}/fullchain.pem
      keyFile: ${tls}/privkey.pem
`,
  }
}

export function prepareHostProxy(input: {
  proxy: 'nginx' | 'traefik'
  release: string
  hostname: string
  port: string
}): Output {
  const error = 'Invalid host proxy parameters'
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Reflect.ownKeys(input).length !== 4 ||
    !['proxy', 'release', 'hostname', 'port'].every((k) => Object.hasOwn(input, k))
  )
    throw Error(error)
  const { proxy, release, hostname, port } = input
  if (
    (proxy !== 'nginx' && proxy !== 'traefik') ||
    typeof release !== 'string' ||
    !/^[a-z](?:[a-z0-9-]{0,22}[a-z0-9])?$/.test(release) ||
    typeof hostname !== 'string' ||
    !dnsName(hostname) ||
    !hostname.includes('.') ||
    !/^[a-z]/.test(hostname.split('.').at(-1) ?? '') ||
    hostname === 'delivery.example' ||
    typeof port !== 'string' ||
    !/^[1-9][0-9]{3,4}$/.test(port) ||
    Number(port) < 1024 ||
    Number(port) > 65535
  )
    throw Error(error)

  const render = proxy === 'nginx' ? nginx : traefik
  return render(release, hostname, 'http://127.0.0.1:' + port, '/etc/vibeone/tls/' + release)
}
