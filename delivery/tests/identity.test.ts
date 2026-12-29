import test from 'node:test'
import assert from 'node:assert/strict'
import { SignJWT, exportJWK, generateKeyPair } from 'jose'
import { calculatePKCECodeChallenge } from 'openid-client'
import { loadConfig } from '../apps/server/config.ts'
import { checkIdentityService } from '../apps/server/oidc.ts'
import { createServer } from '../apps/server/server.ts'
import { Store } from '../apps/server/store.ts'
import { testKey } from './fixtures.ts'

const issuer = 'https://id.example.org'
const host = 'delivery.example.org'
const origin = 'https://' + host
const headers = { host, origin, 'x-vibeone': 'web' }
const account = { id: 'alice', subject: 'employee-alice' }
const input = {
  users: [account],
  projects: [
    { id: 'SS', name: '订单项目', members: [{ id: 'alice', name: 'Alice', roles: ['admin'] }] },
  ],
  oidc: { issuer, clientId: 'vibeone', name: '公司', secret: 'OIDC_SECRET' },
}
test('single issuer, unique subjects and explicit methods are mandatory', () => {
  assert.throws(() => loadConfig({ ...input, users: [{ ...account, key: 'LOCAL_KEY' }] }, testKey))
  assert.throws(() =>
    loadConfig({ ...input, users: [account, { ...account, id: 'another' }] }, testKey),
  )
  assert.throws(() =>
    loadConfig({ ...input, oidc: { ...input.oidc, issuer: 'http://127.0.0.1:8008' } }, testKey),
  )
  assert.throws(() => loadConfig({ ...input, oidc: undefined }, testKey))
  assert.throws(() => loadConfig({ ...input, users: [{ id: 'alice' }] }, testKey))
})
test('OIDC code flow binds browser and subject, checks signed identity and consumes attempts once', async (t) => {
  const store = new Store(':memory:')
  const config = loadConfig(input, testKey)
  const app = await createServer({ config, store, origin })
  t.after(async () => {
    await app.close()
    store.close()
  })
  const { publicKey, privateKey } = await generateKeyPair('RS256')
  const key = await exportJWK(publicKey)
  let nonce = '',
    challenge = '',
    subject = account.subject,
    exchanges = 0,
    jwks = 0
  const idp = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url === issuer + '/.well-known/openid-configuration')
      return Response.json({
        issuer,
        authorization_endpoint: issuer + '/auth',
        token_endpoint: issuer + '/token',
        jwks_uri: issuer + '/keys',
        response_types_supported: ['code'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256'],
        code_challenge_methods_supported: ['S256'],
      })
    if (url === issuer + '/keys') {
      jwks++
      return Response.json({ keys: [{ ...key, alg: 'RS256', kid: 'test', use: 'sig' }] })
    }
    if (url === issuer + '/token') {
      exchanges++
      const params = new URLSearchParams(String(init!.body))
      assert.equal(params.get('redirect_uri'), origin + '/api/oidc/callback')
      assert.equal(await calculatePKCECodeChallenge(params.get('code_verifier')!), challenge)
      const jwt = await new SignJWT({ nonce })
        .setProtectedHeader({ alg: 'RS256', kid: 'test' })
        .setIssuedAt()
        .setIssuer(issuer)
        .setAudience('vibeone')
        .setSubject(subject)
        .setExpirationTime('2m')
        .sign(privateKey)
      return Response.json({
        access_token: 'provider-access-only',
        token_type: 'Bearer',
        id_token: jwt,
      })
    }
    throw Error('No network in this test')
  }
  t.mock.method(globalThis, 'fetch', idp)
  const session = await app.inject({ url: '/api/session', headers })
  assert.deepEqual(session.json().login, { key: false, enterprise: '公司' })
  const bad = await app.inject({
    method: 'POST',
    headers,
    url: '/api/session',
    payload: { token: account.subject },
  })
  assert.equal(bad.statusCode, 401)
  const begin = async (fragment: string) => {
    const r = await app.inject({
      headers,
      url: '/api/oidc/start',
      method: 'POST',
      payload: { fragment },
    })
    assert.equal(r.statusCode, 200, r.body)
    const url = new URL(r.json().url)
    assert.equal(url.origin, issuer)
    assert.equal(url.searchParams.get('scope'), 'openid')
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
    challenge = url.searchParams.get('code_challenge')!
    nonce = url.searchParams.get('nonce')!
    const state = url.searchParams.get('state')!
    const cookie = String(r.headers['set-cookie'])
    assert.ok(
      cookie.includes('SameSite=Lax') && cookie.includes('HttpOnly') && cookie.includes('Secure'),
    )
    return { cookie: cookie.split(';')[0]!, state }
  }
  const callback = ({ cookie, state }: { cookie: string; state: string }) =>
    app.inject({
      headers: { host, cookie },
      url: '/api/oidc/callback?code=local-code&state=' + encodeURIComponent(state),
    })
  const rejected = await app.inject({
    headers,
    url: '/api/oidc/start',
    method: 'POST',
    payload: { fragment: 'https://external.example' },
  })
  assert.equal(rejected.statusCode, 400)
  const attempt = await begin('#/SS/work/SS-1/overview')
  assert.equal((await callback({ ...attempt, cookie: '' })).headers.location, '/#auth-error')
  assert.equal(exchanges, 0)
  const success = await callback(attempt)
  assert.equal(success.statusCode, 303)
  assert.equal(success.headers.location, '/#/SS/work/SS-1/overview')
  assert.equal(exchanges, 1)
  assert.ok(jwks > 0)
  const sessionCookie = success.cookies.find((c) => c.name === '__Host-vibeone')!
  assert.ok(sessionCookie.httpOnly && sessionCookie.secure)
  const cookie = sessionCookie.name + '=' + sessionCookie.value
  const auth = await app.inject({ url: '/api/session', headers: { host, cookie } })
  assert.equal(auth.json().user.id, 'alice')
  assert.doesNotMatch(auth.body, /employee-alice|provider-access-only/)
  assert.equal((await callback(attempt)).headers.location, '/#auth-error')
  assert.equal(exchanges, 1)
  const expiring = await begin('')
  const later = Date.now() + 301000
  const now = t.mock.method(Date, 'now', () => later)
  assert.equal((await callback(expiring)).headers.location, '/#auth-error')
  now.mock.restore()
  const wrongState = await begin('')
  assert.equal(
    (await callback({ ...wrongState, state: 'invalid' })).headers.location,
    '/#auth-error',
  )
  const wrongNonce = await begin('')
  nonce = 'different'
  assert.equal((await callback(wrongNonce)).headers.location, '/#auth-error')
  subject = 'unknown-user'
  assert.equal((await callback(await begin(''))).headers.location, '/#auth-error')
})

test('the discovery-only check makes one anonymous GET, flags missing capabilities, and never starts sign-in', async (t) => {
  const seen: { url: string; auth: string | null; body: BodyInit | null | undefined }[] = []
  const meta = {
    issuer,
    authorization_endpoint: issuer + '/auth',
    token_endpoint: issuer + '/token',
    jwks_uri: issuer + '/keys',
    response_types_supported: ['code'],
    token_endpoint_auth_methods_supported: ['client_secret_basic'],
    code_challenge_methods_supported: ['S256'],
  }
  const service = { issuer, clientId: 'id', method: 'client_secret_basic' as const }
  t.mock.method(globalThis, 'fetch', async (url: RequestInfo | URL, init?: RequestInit) => {
    seen.push({
      url: String(url),
      auth: new Headers(init?.headers).get('authorization'),
      body: init?.body,
    })
    return Response.json(meta)
  })
  const result = await checkIdentityService(service)
  assert.deepEqual(result, {
    issuer,
    features: { code: 'supported', pkce: 'supported', method: 'supported' },
    compatible: true,
    loginVerified: false,
  })
  assert.deepEqual(seen, [
    { url: issuer + '/.well-known/openid-configuration', auth: null, body: undefined },
  ])
  meta.code_challenge_methods_supported = ['plain']
  assert.equal((await checkIdentityService(service)).compatible, false)
  meta.jwks_uri = 'http://localhost/keys'
  await assert.rejects(checkIdentityService(service), /Discovery failed/)
  meta.jwks_uri = issuer + '/keys'
  meta.issuer = 'https://elsewhere.example.org'
  await assert.rejects(checkIdentityService(service), /Discovery failed/)
  assert.equal(seen.length, 4)
})
