import { randomBytes } from 'node:crypto'
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { z } from 'zod'
import type { Session } from '../../packages/contracts/views.ts'
import type { Context } from './context.ts'
import { type Config, digest, getMember, getProject, sameToken, projectKey } from './config.ts'
import { projectPageSize } from '../../packages/contracts/project-notices.ts'
import { unreadByProject } from './notifications.ts'
import { Directory } from './directory.ts'
import { enterpriseAccess } from './oidc.ts'
import { Problem, requireThat } from './errors.ts'
import type { Store } from './store.ts'
import { id } from '../../packages/contracts/commands.ts'

const login = z.strictObject({ token: z.string().trim().max(4096).optional() })
const params = z.object({ project: projectKey })
const maxAge = 8 * 60 * 60
export const parameter = (req: FastifyRequest) => z.object({ id }).parse(req.params).id
export const projectId = (req: FastifyRequest) => params.parse(req.params).project
export function bearer(req: FastifyRequest) {
  return /^Bearer ([^\s]+)$/i.exec(req.headers.authorization ?? '')?.[1]
}
export function machine(req: FastifyRequest, config: Config, secret?: string) {
  requireThat(
    secret && sameToken(bearer(req), config.secret(secret)),
    '接入凭据无效',
    401,
    'invalid_credential',
  )
}
// Node's normalized header map keeps only the first Host. Reject ambiguous HTTP/1 requests.
function singleHost(raw: readonly string[]) {
  let seen = false
  for (let i = 0; i < raw.length; i += 2) {
    if (raw[i]?.toLowerCase() !== 'host') continue
    if (seen) return false
    seen = true
  }
  return seen
}

export function secureAccess(
  app: FastifyInstance,
  config: Config,
  store: Store,
  origin: string,
  demo: boolean,
) {
  const directory = new Directory(config, store, demo)
  const publicUrl = new URL(origin)
  const secure = publicUrl.protocol === 'https:'
  const authorities = new Set([publicUrl.host])
  // Some scrapers include :443. Do not normalize incoming Host as a URL or trust forwarding headers.
  if (secure && !publicUrl.port) authorities.add(publicUrl.hostname + ':443')
  const cookie = secure ? '__Host-vibeone' : 'vibeone-' + (publicUrl.port || 'local')
  const sessions = new Map<string, { id: string; expires: number; revision: string }>()
  function clean() {
    for (const [token, session] of sessions)
      if (session.expires <= Date.now()) sessions.delete(token)
  }
  const users = new Map<string, string>(),
    machines = new Map<string, string>()
  for (const user of config.users) if (user.key) users.set(digest(config.secret(user.key)), user.id)
  for (const p of config.projects) {
    const refs = [
      p.runnerKey,
      p.intakeKey,
      p.alertKey,
      p.metricsKey,
      p.auditKey,
      p.quality?.key,
      ...p.environments.map((e) => (e.delivery === 'webhook' ? e.receiptKey : undefined)),
    ]
    for (const key of refs)
      if (key) machines.set(digest(config.secret(key)), 'machine/' + p.id + '/' + machines.size)
  }
  function owner(token?: string) {
    if (!token) return
    const key = digest(token)
    return users.get(key) ?? (token.startsWith('vo_member_') ? directory.owner(key) : undefined)
  }
  const anonymous = (req: FastifyRequest) => 'address/' + req.ip
  function rateKey(req: FastifyRequest) {
    if (req.headers.authorization) {
      const token = bearer(req)
      if (!token) return anonymous(req)
      const key = digest(token),
        user = owner(token)
      return user ? 'member/' + user : (machines.get(key) ?? anonymous(req))
    }
    const uid = browser(req)?.id
    return uid ? 'member/' + uid : anonymous(req)
  }
  function loginBucket(req: FastifyRequest) {
    const body = login.safeParse(req.body)
    const uid = body.success ? owner(body.data.token) : undefined
    return uid ? 'login/' + uid : anonymous(req)
  }
  function browser(req: FastifyRequest) {
    const token = req.cookies[cookie]
    if (!token) return undefined
    const session = sessions.get(digest(token))
    return session && session.expires > Date.now() ? session : undefined
  }
  function checkBrowser(req: FastifyRequest) {
    const session = browser(req)
    requireThat(
      session && req.headers['x-vibeone-session'] === session.revision,
      '登录状态已更新，请重新核对当前账号',
      401,
      'session_changed',
    )
    return session.id
  }
  function describe(uid?: string, sessionRevision?: string): Session {
    const projects = config.projects.filter((p) => p.members.some((m) => uid === m.id))
    const user = projects[0]?.members.find((m) => uid === m.id)
    return {
      sessionRevision,
      login: {
        key: directory.supportsInvites || config.users.some((u) => !!u.key),
        enterprise: config.oidc?.name,
        invitation: directory.supportsInvites || undefined,
      },
      demo,
      user: user ? { id: user.id, name: user.name } : null,
      projects: projects.map((p) => ({ id: p.id, name: p.name })),
    }
  }
  app.addHook('onRequest', async (req, reply) => {
    if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store')
    if (req.url === '/healthz' || req.url === '/readyz') return
    requireThat(singleHost(req.raw.rawHeaders), '请求必须有且只有一个 Host', 400)
    const host = req.headers.host
    requireThat(host && authorities.has(host.toLowerCase()), '主机与服务配置不符', 403)
    if (req.headers.origin !== undefined)
      requireThat(req.headers.origin === publicUrl.origin, '禁止跨站请求', 403)
    if (
      !['GET', 'HEAD'].includes(req.method) &&
      !req.url.startsWith('/api/hooks/') &&
      !req.url.startsWith('/api/runners/') &&
      !bearer(req)
    ) {
      requireThat(
        req.headers['x-vibeone'] === 'web' && req.headers.origin === publicUrl.origin,
        '写入需要同源验证',
        403,
      )
    }
  })
  function issue(req: FastifyRequest, reply: FastifyReply, uid?: string) {
    requireThat(uid && describe(uid).user, '用户访问密钥无效或未分配项目', 401, 'unauthorized')
    clean()
    if (req.cookies[cookie]) sessions.delete(digest(req.cookies[cookie]))
    requireThat(sessions.size < 10_000, '会话已满，请稍后重试', 503)
    const value = randomBytes(32).toString('base64url')
    const revision = randomBytes(16).toString('base64url')
    sessions.set(digest(value), { id: uid, expires: Date.now() + maxAge * 1000, revision })
    reply.setCookie(cookie, value, {
      path: '/',
      sameSite: 'strict',
      httpOnly: true,
      secure,
      maxAge,
    })
    return describe(uid, revision)
  }
  if (!demo) enterpriseAccess(app, config, origin, issue)
  app.get('/api/session', async (req) => {
    if (req.headers.authorization) return describe(owner(bearer(req)))
    const found = browser(req)
    return describe(found?.id, found?.revision)
  })
  app.post(
    '/api/session',
    {
      config: {
        rateLimit: {
          hook: 'preHandler',
          keyGenerator: loginBucket,
          max: demo ? 60 : 12,
          timeWindow: '1 minute',
        },
      },
    },
    async (req, reply) => {
      const { token } = login.parse(req.body)
      const uid = demo && !token ? config.users[0]?.id : owner(token)
      return issue(req, reply, uid)
    },
  )
  app.delete('/api/session', async (req, reply) => {
    if (browser(req)) checkBrowser(req)
    if (req.cookies[cookie]) sessions.delete(digest(req.cookies[cookie]))
    reply.clearCookie(cookie, { path: '/', httpOnly: true, sameSite: 'strict', secure })
    return describe()
  })
  const context = (req: FastifyRequest): Context => {
    const uid = req.headers.authorization ? owner(bearer(req)) : checkBrowser(req)
    if (!uid) throw new Problem(401, 'unauthorized', '请重新登录')
    const project = getProject(config, projectId(req))
    return { store, project, member: getMember(project, uid) }
  }
  const selection = z.strictObject({
    ids: z
      .string()
      .max(projectPageSize * 13 - 1)
      .transform((ids) => ids.split(','))
      .pipe(
        z
          .array(projectKey)
          .min(1)
          .max(projectPageSize)
          .refine((ids) => new Set(ids).size === ids.length),
      ),
  })
  app.get(
    '/api/session/project-notices',
    { config: { rateLimit: { max: 90, timeWindow: '1 minute', keyGenerator: rateKey } } },
    async (req) => {
      requireThat(req.headers.authorization === undefined, '需要当前浏览器会话', 401)
      const uid = checkBrowser(req)
      const { ids } = selection.parse(req.query)
      // Check every membership first. Do not expose partial results or a hidden project name.
      const contexts = ids.map((id) => {
        const project = getProject(config, id)
        return { store, project, member: getMember(project, uid) }
      })
      const today = store.now().slice(0, 10)
      return contexts.map((ctx) => unreadByProject(ctx, today))
    },
  )
  const team = '/api/projects/:project/members'
  app.get(team, async (req) => directory.list(context(req)))
  app.post(
    team,
    { config: { rateLimit: { max: 60, timeWindow: '1 minute', keyGenerator: rateKey } } },
    async (req) => {
      const result = directory.change(context(req), req.body)
      for (const [key, session] of sessions) if (session.id === result.id) sessions.delete(key)
      return result
    },
  )
  app.post(
    '/api/invitations/redeem',
    { config: { rateLimit: { max: 12, timeWindow: '1 minute', keyGenerator: anonymous } } },
    async (req) => directory.redeem(req.body),
  )
  return { context, rateKey }
}
