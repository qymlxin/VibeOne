import test from 'node:test'
import assert from 'node:assert/strict'
import {
  blankInstall,
  exampleInstall,
  prepareInstall,
  type InstallDraft,
} from '../packages/contracts/install-values.ts'

const base = {
  ...blankInstall,
  hostname: 'desk.corp.test',
  image: 'registry.corp.test:5050/team/shop@sha256:' + '0'.repeat(64),
}
const local = 'vibeone:0.3.0-123456abcd19-amd64'
function prepare(changes: Partial<InstallDraft>) {
  const result = prepareInstall({ ...base, ...changes })
  assert.ok('content' in result, JSON.stringify(result))
  return result
}
function reject(field: keyof InstallDraft, values: string[], data: Partial<InstallDraft> = {}) {
  for (const value of values) {
    const result = prepareInstall({ ...base, ...data, [field]: value })
    assert.ok('error' in result, field + ' ' + value)
    assert.equal(result.field, field)
  }
}
test('Compose emits exactly three deployment parameters and a local inspection command', () => {
  const file = prepare({ image: local, port: '1024', release: 'lab' })
  assert.equal(file.file, 'lab.compose.env')
  assert.equal(
    file.content,
    'VIBEONE_IMAGE=' + local + '\nVIBEONE_ORIGIN=https://desk.corp.test\nVIBEONE_HOST_PORT=1024\n',
  )
  assert.equal(
    file.check,
    'docker compose --env-file ./lab.compose.env -p lab -f compose.yaml config',
  )
  assert.ok(prepare({ port: '65535' }).content.includes(base.image))
  reject('port', ['1023', '65536', '04819', '8888\n', '1e04', '$(echo)'])
  reject('image', [
    'foo:latest',
    'vibeone:latest',
    local + '-other',
    'vibeone:0.3.0-123abcd45678-armv7',
  ])
})
test('Helm exports dedicated names for one route without copying edits from another route', () => {
  const d = {
    method: 'helm',
    namespace: 'ops',
    gateway: 'external',
    listener: 'secure',
    className: 'traefik',
    tlsSecret: 'tls',
    pullSecret: 'registry',
  }
  const ingress = prepare({ ...d, edge: 'ingress' })
  assert.equal(
    ingress.check,
    'helm template vibeone ./deploy/helm/vibeone --namespace ops -f ./vibeone.values.json',
  )
  assert.deepEqual(JSON.parse(ingress.content).route, {
    kind: 'ingress',
    className: 'traefik',
    tlsSecret: 'tls',
  })
  const gateway = prepare({ ...d, edge: 'gateway', port: 'ignore' })
  assert.deepEqual(JSON.parse(gateway.content).route, {
    kind: 'gateway',
    gateway: 'external',
    listener: 'secure',
  })
  assert.deepEqual(JSON.parse(prepare(d).content).route, { kind: 'internal' })
  reject('image', [local], d)
  reject('edge', ['other'], d)
  reject('pullSecret', [base.credentials], d)
  reject('tlsSecret', [base.credentials, d.pullSecret, ''], { ...d, edge: 'ingress' })
  for (const field of [
    'settings',
    'credentials',
    'claim',
    'revision',
    'namespace',
    'gateway',
    'listener',
  ] as const)
    reject(field, ['../name', 'Upper', '', 'a'.repeat(64), '--namespace=other'], {
      ...d,
      edge: 'gateway',
    })
})
test('Both exports reject samples, shell fragments and placeholder registries', () => {
  for (const method of ['helm', 'compose']) {
    const d = { method }
    const sample = exampleInstall(method)
    reject(
      'hostname',
      [
        sample.hostname,
        'https://test.intra',
        '*.corp.test',
        'desk.corp.test:443',
        'a.7',
        'd.a.' + 'a'.repeat(64),
        'desk.corp.test\nINJECT=1',
      ],
      d,
    )
    reject(
      'image',
      [
        sample.image,
        base.image + '\nKEY=1',
        base.image + '@other',
        base.image + ' ',
        base.image.replace('5050', '70000'),
        '$IMAGE',
      ],
      d,
    )
    reject(
      'release',
      ['--help', 'x.y', '1shop', 'desk && echo', 'a'.repeat(54), 'echo\n', '-', ''],
      d,
    )
    assert.ok(prepare({ ...d, release: 's'.repeat(53) }).file.startsWith('s'.repeat(53)))
  }
})

test('Compose and Helm reject invalid ASCII encodings before the service parses its HTTPS origin', () => {
  for (const method of ['compose', 'helm']) {
    reject('hostname', ['xn--x.corp.test', 'corp.xn--u', 'xn--a.test', '中国.test'], { method })
    const hostname = 'xn--fiqs8s.test'
    assert.ok(prepare({ method, hostname }).content.includes(hostname))
  }
})
