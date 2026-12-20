import { execFileSync } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import tls from 'node:tls'
import type { TcpNetConnectOpts } from 'node:net'
import { once } from 'node:events'
import type { TestContext } from 'node:test'

const edgeHost = 'orders.example'
function certificates(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'vo-gateways-tls-'))
  t.after(() => rmSync(cwd, { force: true, recursive: true }))
  const save = (file: string, value: string) =>
    writeFileSync(join(cwd, file), value, { mode: 0o600 })
  const read = (file: string) => readFileSync(join(cwd, file), 'utf8')
  const openssl = (...commands: string[]) =>
    execFileSync('openssl', commands, { cwd, stdio: 'pipe' })
  for (const name of ['root', 'intermediate', 'leaf', 'untrusted'])
    openssl(
      'req',
      '-new',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:prime256v1',
      '-sha256',
      '-nodes',
      '-subj',
      '/CN=' + (name === 'leaf' ? edgeHost : 'Isolated ' + name),
      '-keyout',
      name + '.key',
      '-out',
      name + '.csr',
    )
  save('ca.ext', 'basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n')
  save(
    'leaf.ext',
    'basicConstraints=critical,CA:FALSE\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:' +
      edgeHost +
      '\n',
  )
  let serial = 1
  const sign = (name: string, issuer: string, days: number, out = name) => {
    const ca =
      name === issuer
        ? ['-signkey', name + '.key']
        : ['-CA', issuer + '.crt', '-CAkey', issuer + '.key']
    openssl(
      'x509',
      '-req',
      '-in',
      name + '.csr',
      ...ca,
      '-set_serial',
      String(serial++),
      '-days',
      String(days),
      '-extfile',
      name === 'leaf' ? 'leaf.ext' : 'ca.ext',
      '-out',
      out + '.crt',
    )
  }
  sign('root', 'root', 730)
  sign('untrusted', 'untrusted', 730)
  sign('intermediate', 'root', 8)
  sign('leaf', 'root', 61)
  sign('leaf', 'root', 120, 'renewed')
  sign('leaf', 'untrusted', 61, 'untrustedLeaf')
  sign('leaf', 'intermediate', 61, 'chained')
  save(
    'ca.cnf',
    [
      '[ca]',
      'default_ca=local',
      '[local]',
      'database=index',
      'serial=serial',
      'new_certs_dir=.',
      'private_key=root.key',
      'certificate=root.crt',
      'default_md=sha256',
      'policy=any',
      'unique_subject=no',
      '[any]',
      'commonName=supplied',
    ].join('\n'),
  )
  save('index', '')
  save('serial', '10\n')
  for (const [name, year] of [
    ['expired', 2001],
    ['future', 2098],
  ] as const)
    openssl(
      'ca',
      '-batch',
      '-notext',
      '-config',
      'ca.cnf',
      '-startdate',
      year + '0101000000Z',
      '-enddate',
      year + '0201000000Z',
      '-extfile',
      'leaf.ext',
      '-in',
      'leaf.csr',
      '-out',
      name + '.crt',
    )
  return {
    root: read('root.crt'),
    key: read('leaf.key'),
    certs: {
      current: read('leaf.crt'),
      renewed: read('renewed.crt'),
      untrusted: read('untrustedLeaf.crt'),
      expired: read('expired.crt'),
      future: read('future.crt'),
      chained: read('chained.crt') + read('intermediate.crt'),
    },
  }
}
export async function certificateServer(t: TestContext) {
  const { root, key, certs } = certificates(t)
  const server = tls.createServer({ key, cert: certs.current })
  const sockets = new Set<tls.TLSSocket>()
  let bytes = 0
  server.on('secureConnection', (s) => {
    sockets.add(s)
    s.on('data', (data) => (bytes += data.length))
    s.on('error', () => {})
    s.once('close', () => sockets.delete(s))
  })
  t.after(() => {
    for (const s of sockets) s.destroy()
    server.close()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('Missing loopback endpoint')
  const getCerts = tls.getCACertificates
  t.mock.method(tls, 'getCACertificates', (source?: Parameters<typeof getCerts>[0]) =>
    source === 'system' ? [...getCerts(source), root] : getCerts(source),
  )
  const connect = tls.connect
  const options: (tls.ConnectionOptions & Pick<TcpNetConnectOpts, 'autoSelectFamily'>)[] = []
  // Only this test process redirects the fixed destination to the loopback fixture.
  t.mock.method(tls, 'connect', (input: tls.ConnectionOptions) => {
    options.push(input)
    return connect({ ...input, host: '127.0.0.1', port: address.port })
  })
  return {
    host: edgeHost,
    options,
    bytes: () => bytes,
    expires: new X509Certificate(certs.current).validToDate.valueOf(),
    present: (name: keyof typeof certs) => server.setSecureContext({ key, cert: certs[name] }),
  }
}
