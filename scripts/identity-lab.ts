// Self-contained Linux lab. Only disposable accounts and loopback endpoints.
import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID, createHash, X509Certificate } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { createServer as tlsServer } from 'node:https'
import { request as forward } from 'node:http'
import { createServer as tcpServer, type Server } from 'node:net'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { setDefaultCACertificates } from 'node:tls'
import { setTimeout as pause } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { chromium, type Page, type Browser } from '@playwright/test'
import * as oidc from 'openid-client'
import { fromFile, initialize } from '../apps/server/instance.ts'
import { Store } from '../apps/server/store.ts'
import { createServer } from '../apps/server/server.ts'
import { checkIdentityService } from '../apps/server/oidc.ts'
import { identityReview, applyIdentity } from './identity-setup.ts'

const image =
  'ghcr.io/dexidp/dex@sha256:65b72ca0f4b0bf6d4ada84ec21da8851782563404ac7b8f926923d27ceced9ab'
const host = '127.0.0.2',
  idp = '127.0.0.1'
async function bind(server: Server, address: string) {
  await new Promise<void>((ok, fail) => {
    server.once('error', fail)
    server.listen(0, address, () => ok())
  })
  const bound = server.address()
  if (!bound || typeof bound === 'string') throw Error()
  return bound.port
}
const run = (cmd: string, args: string[], input?: string) =>
  execFileSync(cmd, args, { input, encoding: 'utf8', stdio: 'pipe', timeout: 30000 }).trim()
let stage = 'checking Linux, Chromium, Docker and the pinned Dex image'
async function lab() {
  if (process.platform !== 'linux' || !process.getuid?.() || !setDefaultCACertificates)
    throw Error()
  run('docker', ['image', 'inspect', '--format', '{{.Id}}', image])
  const executablePath = process.env.VIBEONE_CHROMIUM ?? '/usr/bin/chromium'
  run(executablePath, ['--version'])
  const root = mkdtempSync(join(tmpdir(), 'vibeone-dex-'))
  const docker = 'vo-idp-' + randomUUID()
  let started = false,
    browser: Browser | undefined,
    proxy: ReturnType<typeof tlsServer> | undefined
  const store = new Store(':memory:')
  let app: Awaited<ReturnType<typeof createServer>> | undefined
  try {
    stage = 'generating throwaway TLS and password fixtures'
    const mount = join(root, 'provider')
    mkdirSync(mount, { mode: 0o700 })
    const tlsKey = join(mount, 'test.key'),
      tlsCert = join(mount, 'test.crt')
    run('openssl', [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      tlsKey,
      '-out',
      tlsCert,
      '-days',
      '1',
      '-subj',
      '/CN=VibeOne Lab',
      '-addext',
      'subjectAltName=IP:' + host + ',IP:' + idp,
    ])
    const cert = readFileSync(tlsCert)
    setDefaultCACertificates([cert])
    const spki = createHash('sha256')
      .update(new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' }))
      .digest('base64')
    const reserved = tcpServer(),
      servicePort = await bind(reserved, idp)
    await new Promise<void>((ok) => reserved.close(() => ok()))
    const issuer = 'https://' + idp + ':' + servicePort + '/dex'
    let upstream = 0
    proxy = tlsServer({ cert, key: readFileSync(tlsKey) }, (req, res) => {
      if (req.url?.split('?')[0] === '/resolve') {
        res.setHeader('cache-control', 'no-store')
        res.end('Local callback')
        return
      }
      if (!upstream) {
        res.writeHead(503)
        res.end()
        return
      }
      const conn = forward(
        {
          host: '127.0.0.1',
          port: upstream,
          method: req.method,
          path: req.url,
          headers: req.headers,
        },
        (reply) => {
          res.writeHead(reply.statusCode!, reply.headers)
          reply.pipe(res)
        },
      )
      conn.on('error', () => res.destroy())
      req.pipe(conn)
    })
    const origin = 'https://' + host + ':' + (await bind(proxy, host))
    const secret = randomBytes(32).toString('hex'),
      password = randomBytes(24).toString('hex')
    const email = 'employee@example.test'
    const hash = run(
      'python3',
      [
        '-c',
        'import sys,bcrypt;print(bcrypt.hashpw(sys.stdin.buffer.read(),bcrypt.gensalt()).decode())',
      ],
      password,
    )
    const clientId = 'workspace-test'
    const settings = {
      issuer,
      storage: { type: 'memory' },
      web: { https: idp + ':' + servicePort, tlsCert: '/lab/test.crt', tlsKey: '/lab/test.key' },
      oauth2: { skipApprovalScreen: true, responseTypes: ['code'] },
      staticClients: [
        {
          id: clientId,
          secret,
          name: 'Workspace',
          redirectURIs: [origin + '/resolve', origin + '/api/oidc/callback'],
        },
      ],
      enablePasswordDB: true,
      staticPasswords: [{ email, hash, username: 'employee', userID: randomUUID() }],
    }
    writeFileSync(join(mount, 'fixture.yaml'), JSON.stringify(settings), { mode: 0o600 })
    stage = 'starting the loopback issuer'
    run('docker', [
      'run',
      '--rm',
      '--pull=never',
      '--name',
      docker,
      '-d',
      '--network=host',
      '--read-only',
      '--user',
      process.getuid() + ':' + process.getgid!(),
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges',
      '--mount',
      'type=bind,source=' + mount + ',target=/lab,readonly',
      '--entrypoint',
      '/usr/local/bin/dex',
      image,
      'serve',
      '/lab/fixture.yaml',
    ])
    started = true
    stage = 'checking the discovery document'
    const provider = { clientId, issuer, method: 'client_secret_basic' as const }
    for (let attempt = 0; ; attempt++) {
      try {
        const result = await checkIdentityService(provider)
        assert.ok(result.compatible)
        break
      } catch {
        if (attempt >= 25) throw Error()
        await pause(300)
      }
    }
    console.info('1/4  Dex discovery on loopback TLS passed.')
    stage = 'starting the isolated browser'
    browser = await chromium.launch({
      executablePath,
      args: ['--ignore-certificate-errors-spki-list=' + spki],
    })
    async function page() {
      const p = await browser!.newPage({ locale: 'zh-CN' })
      p.setDefaultTimeout(8000)
      await p.route('**/*', (route) =>
        [origin, new URL(issuer).origin].includes(new URL(route.request().url()).origin)
          ? route.continue()
          : route.abort(),
      )
      return p
    }
    async function signIn(p: Page) {
      await p.locator('input[name=login]').fill(email)
      await p.locator('input[type=password]').fill(password)
      await p.locator('button[type=submit]').click()
    }
    stage = 'resolving the generated test identity from signed claims'
    const registration = await oidc.discovery(
      new URL(issuer),
      clientId,
      { client_secret: secret },
      oidc.ClientSecretBasic(secret),
      { execute: [oidc.enableNonRepudiationChecks] },
    )
    const state = oidc.randomState(),
      nonce = oidc.randomNonce(),
      verifier = oidc.randomPKCECodeVerifier()
    const authorization = oidc.buildAuthorizationUrl(registration, {
      redirect_uri: origin + '/resolve',
      scope: 'openid',
      response_type: 'code',
      state,
      nonce,
      code_challenge_method: 'S256',
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
    })
    const enrollment = await page()
    await enrollment.goto(authorization.href)
    await signIn(enrollment)
    await enrollment.waitForURL((url) => url.origin === origin && url.pathname === '/resolve')
    const tokens = await oidc.authorizationCodeGrant(registration, new URL(enrollment.url()), {
      expectedState: state,
      expectedNonce: nonce,
      pkceCodeVerifier: verifier,
      idTokenExpected: true,
    })
    const sub = tokens.claims()?.sub
    assert.ok(sub)
    await enrollment.context().close()
    stage = 'binding the test identity in a fresh instance'
    const dir = join(root, 'instance'),
      paths = initialize({ directory: dir, project: 'TEAM', name: 'Team', owner: 'Operator' })
    const files = {
      from: join(root, 'plan.json'),
      subjects: join(root, 'subjects'),
      clientSecret: join(root, 'secret'),
    }
    writeFileSync(
      files.from,
      JSON.stringify({
        format: 1,
        action: 'connect',
        project: 'TEAM',
        accounts: ['owner'],
        origin,
        name: 'Dex',
        ...provider,
      }),
    )
    writeFileSync(files.subjects, 'owner=' + sub + '\n', { mode: 0o600 })
    writeFileSync(files.clientSecret, secret + '\n', { mode: 0o600 })
    const review = identityReview(dir, files)
    assert.ok(!JSON.stringify(review).includes(sub))
    applyIdentity(dir, files, review.approval)
    console.info('2/4  Verified the disposable subject and applied the private binding.')
    async function start() {
      const config = fromFile(paths.config, paths.secrets)
      app = await createServer({ config, store, origin, publicDir: resolve('apps/web/dist') })
      upstream = Number(new URL(await app.listen({ host: '127.0.0.1', port: 0 })).port)
    }
    await start()
    stage = 'signing in through the production page'
    const workspace = await page()
    await workspace.goto(origin + '/#/TEAM/members')
    await workspace.getByRole('button', { name: 'Dex · 单点登录' }).click()
    await signIn(workspace)
    await workspace.getByRole('heading', { name: '成员与权限' }).waitFor()
    assert.equal(new URL(workspace.url()).hash, '#/TEAM/members')
    const session = await workspace.evaluate(async () => await (await fetch('/api/session')).json())
    assert.deepEqual(session.projects, [{ id: 'TEAM', name: 'Team' }])
    assert.equal(session.user.id, 'owner')
    assert.ok(!JSON.stringify(session).includes(sub))
    console.info('3/4  Browser sign-in, exact redirect, assigned project and identity passed.')
    stage = 'revoking the mapped account and verifying the old session'
    await app!.close()
    upstream = 0
    writeFileSync(
      files.from,
      JSON.stringify({ format: 1, action: 'restore', project: 'TEAM', accounts: ['owner'] }),
    )
    const restore = { from: files.from }
    applyIdentity(dir, restore, identityReview(dir, restore).approval)
    await start()
    await workspace.reload()
    await workspace.getByLabel('访问密钥', { exact: true }).waitFor()
    assert.equal(await workspace.getByRole('button', { name: 'Dex · 单点登录' }).count(), 0)
    assert.equal(
      (await workspace.evaluate(async () => await (await fetch('/api/session')).json())).user,
      null,
    )
    console.info('4/4  Fresh local key issued, old session rejected and enterprise login removed.')
  } finally {
    await browser?.close().catch(() => {})
    if (app) await app.close().catch(() => {})
    proxy?.closeAllConnections()
    proxy?.close()
    store.close()
    try {
      if (started) run('docker', ['rm', '-f', docker])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }
}
try {
  await lab()
} catch {
  console.error(
    'Identity exercise failed while ' + stage + '. No sensitive browser trace was saved.',
  )
  process.exitCode = 1
}
