import { randomBytes } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import * as client from 'openid-client'
import { type Config, digest, sameToken } from './config.ts'
import { requireThat, Problem } from './errors.ts'

type Accept = (req: FastifyRequest, reply: FastifyReply, id: string) => unknown
type Attempt = { expires: number; state: string; nonce: string; verifier: string; fragment: string }
const start = z.strictObject({
  fragment: z
    .string()
    .regex(/^(?:#\/[A-Za-z0-9_/-]{0,240})?$/)
    .default(''),
})
const lifetime = 300
const limit = { config: { rateLimit: { max: 20, timeWindow: 60_000 } } }
type Provider = Pick<NonNullable<Config['oidc']>, 'issuer' | 'clientId' | 'method'>
function discoverIdentity(settings: Provider, secret?: string) {
  const auth =
    secret === undefined
      ? client.None()
      : settings.method === 'client_secret_basic'
        ? client.ClientSecretBasic(secret)
        : client.ClientSecretPost(secret)
  return client
    .discovery(
      new URL(settings.issuer),
      settings.clientId,
      secret ? { client_secret: secret } : undefined,
      auth,
      {
        timeout: 8,
        execute: [client.enableNonRepudiationChecks],
      },
    )
    .then((c) => {
      const meta = c.serverMetadata()
      for (const endpoint of [meta.authorization_endpoint, meta.token_endpoint, meta.jwks_uri]) {
        requireThat(endpoint, '身份服务端点缺失')
        const url = new URL(endpoint)
        requireThat(
          url.protocol === 'https:' && !url.username && !url.password && !url.hash,
          '身份服务端点不可用',
        )
      }
      return c
    })
}
export async function checkIdentityService(settings: Provider) {
  try {
    const metadata = (await discoverIdentity(settings)).serverMetadata()
    const capability = (items: readonly string[] | undefined, expected: string) =>
      items === undefined ? 'unspecified' : items.includes(expected) ? 'supported' : 'unsupported'
    const features = {
      code: capability(metadata.response_types_supported, 'code'),
      pkce: capability(metadata.code_challenge_methods_supported, 'S256'),
      method: capability(metadata.token_endpoint_auth_methods_supported, settings.method),
    }
    return {
      issuer: metadata.issuer,
      features,
      compatible: !Object.values(features).includes('unsupported'),
      loginVerified: false as const,
    }
  } catch {
    throw Error(
      'Discovery failed. Check the issuer, HTTPS endpoints, trust chain and connectivity.',
    )
  }
}
export function enterpriseAccess(
  app: FastifyInstance,
  config: Config,
  origin: string,
  accept: Accept,
) {
  const settings = config.oidc
  if (!settings) return
  const secure = new URL(origin).protocol === 'https:'
  const cookie = secure ? '__Host-vibeone-flow' : 'vibeone-flow-' + new URL(origin).port
  const path = '/api/oidc/callback'
  const redirect = origin + path
  const pending = new Map<string, Attempt>()
  let discovery: Promise<client.Configuration> | undefined
  function provider() {
    if (!discovery) {
      discovery = discoverIdentity(settings!, config.secret(settings!.secret)).catch(() => {
        discovery = undefined
        throw new Problem(503, 'sso_unavailable', '暂时无法连接企业身份服务，请稍后重试')
      })
    }
    return discovery
  }
  app.post('/api/oidc/start', limit, async (req, reply) => {
    const { fragment } = start.parse(req.body)
    const c = await provider()
    const verifier = client.randomPKCECodeVerifier()
    const state = client.randomState(),
      nonce = client.randomNonce()
    const url = client.buildAuthorizationUrl(c, {
      redirect_uri: redirect,
      scope: 'openid',
      response_type: 'code',
      state,
      nonce,
      code_challenge_method: 'S256',
      code_challenge: await client.calculatePKCECodeChallenge(verifier),
    })
    const now = Date.now()
    for (const [id, attempt] of pending) if (attempt.expires <= now) pending.delete(id)
    const old = req.cookies[cookie]
    if (old) pending.delete(digest(old))
    requireThat(pending.size < 2000, '待处理的登录请求过多', 503)
    const flow = randomBytes(32).toString('base64url')
    pending.set(digest(flow), { state, nonce, verifier, fragment, expires: now + lifetime * 1000 })
    reply.setCookie(cookie, flow, {
      httpOnly: true,
      path: '/',
      sameSite: 'lax',
      secure,
      maxAge: lifetime,
    })
    return { url: url.href }
  })
  app.get(path, limit, async (req, reply) => {
    const id = digest(req.cookies[cookie] ?? '')
    const attempt = pending.get(id)
    pending.delete(id)
    reply.clearCookie(cookie, { path: '/', httpOnly: true, sameSite: 'lax', secure })
    try {
      const url = new URL(origin + req.url)
      requireThat(
        attempt &&
          attempt.expires > Date.now() &&
          sameToken(url.searchParams.get('state') ?? undefined, attempt.state),
        '登录已失效',
      )
      const c = await provider()
      const tokens = await client.authorizationCodeGrant(c, url, {
        pkceCodeVerifier: attempt.verifier,
        expectedState: attempt.state,
        expectedNonce: attempt.nonce,
        idTokenExpected: true,
      })
      const claims = tokens.claims()
      requireThat(claims?.sub, '缺少用户标识')
      const user = config.users.find((u) => u.subject === claims.sub)
      requireThat(user, '身份未分配')
      accept(req, reply, user.id)
      return reply.redirect('/' + attempt.fragment, 303)
    } catch {
      // Do not forward error details or the callback query string to the browser.
      return reply.redirect('/#auth-error', 303)
    }
  })
}
