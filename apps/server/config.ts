import {
  businessRule,
  businessUrl,
  separateBusinessUrl,
} from '../../packages/contracts/business.ts'
import {
  gitlabGraphqlInt,
  gitlabProjectUrl,
  gitlabReplyPolicy,
} from '../../packages/contracts/gitlab-replies.ts'
import { wecomScope } from '../../packages/contracts/wecom-scope.ts'
import { githubReplyPolicy, feishuReplyPolicy } from '../../packages/contracts/source-replies.ts'
import { draftEndpoint } from '../../packages/contracts/intake-drafts.ts'
import {
  domainName,
  certificateDays,
  dnsRecord,
  expectedAnswers,
} from '../../packages/contracts/domain-health.ts'
import {
  metricComparison,
  prometheusBase,
  prometheusWindow,
} from '../../packages/contracts/prometheus.ts'
import { nodeCapacity, nodeCapacityUrl } from '../../packages/contracts/node-capacity.ts'
import { monitorRule } from '../../packages/contracts/monitor.ts'
import { pluginGroups } from '../../packages/contracts/catalog.ts'
export { pluginGroups } from '../../packages/contracts/catalog.ts'
import { createHash, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import {
  permissions,
  engines,
  channelSources,
  type Member,
  type Permission,
  allowed,
} from '../../packages/contracts/model.ts'
import { mergeTarget, validProject } from '../../packages/contracts/merge.ts'
import { runtimeBinding } from '../../packages/contracts/runtime.ts'
import { clusterOrigin, objectTarget } from '../../packages/contracts/kube-objects.ts'
import { imageBinding, imageMapping } from '../../packages/contracts/kubernetes.ts'
import { dnsName, packagePattern, type ImageTarget } from '../../packages/contracts/images.ts'
import { forbidden, notFound } from './errors.ts'

export const slug = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/)
export const projectKey = z.string().regex(/^[A-Z][A-Z0-9]{1,11}$/)
const label = z.string().trim().min(1).max(100)
const secretRef = z.string().regex(/^[A-Z][A-Z0-9_]{2,99}$/)
export const endpoint = z.url().refine((value) => {
  const u = new URL(value)
  return (
    !u.username &&
    !u.password &&
    !u.hash &&
    (u.protocol === 'https:' ||
      (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)))
  )
}, 'Use HTTPS, or HTTP on loopback, without embedded credentials or fragments')
const name = z.strictObject({ id: slug, name: label })
const replyChat = z.strictObject({ conversations: z.array(label).min(1).max(100) })
const comment = z.strictObject({ token: secretRef })
const chat = z.strictObject({
  appId: label,
  secret: secretRef,
  conversations: z.array(label).min(1),
})
const base = name.extend({ environment: slug, owner: label })
const service = base.extend({ url: endpoint, bearer: secretRef.optional() })
const tlsDatabase = base.extend({
  host: z
    .string()
    .refine(
      (host) => dnsName(host) && !/^[\d.]+$/.test(host),
      'Expected a DNS name for TLS identity verification',
    ),
  user: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[^\s\0\x01-\x1f\x7f]+$/),
  password: secretRef,
})
const port = z.number().int().min(1).max(65535)
const observedService = service.extend({
  url: endpoint.refine((value) => !new URL(value).search, 'Unexpected query parameters'),
  bearer: secretRef,
})
const resource = z.discriminatedUnion('type', [
  observedService.extend({
    type: z.literal('search'),
    scheme: z.enum(['Bearer', 'ApiKey']).default('Bearer'),
    minimum: z.enum(['green', 'yellow']).default('green'),
  }),
  observedService.extend({
    type: z.literal('tempo'),
    query: z.string().trim().min(1).max(1200),
    tenant: z
      .string()
      .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/)
      .optional(),
    windowMinutes: z.int().min(1).max(1440).default(15),
    maxTraces: z.int().min(0).max(99).default(0),
  }),
  service
    .extend({ type: z.literal('http'), acceptance: businessRule.optional() })
    .refine((r) => !r.acceptance || businessUrl(r.url), 'Invalid business check URL'),
  base.extend({ type: z.literal('tls'), host: domainName, minDays: certificateDays.default(30) }),
  base
    .extend({
      type: z.literal('dns'),
      host: domainName,
      record: dnsRecord,
      expected: z.array(z.string().max(254)).min(1).max(16),
    })
    .transform((r, ctx) => {
      const expected = expectedAnswers(r.host, r.record, r.expected)
      if (!expected) {
        ctx.addIssue({
          code: 'custom',
          path: ['expected'],
          message: 'Invalid expected DNS answers',
        })
        return z.NEVER
      }
      return { ...r, expected }
    }),
  service.extend({
    type: z.literal('runtime'),
    target: runtimeBinding,
    bearer: secretRef,
    url: endpoint.refine(
      (value) => !new URL(value).search,
      'No parameters on a runtime status URL',
    ),
  }),
  service
    .extend({ type: z.literal('node'), capacity: nodeCapacity.optional() })
    .refine((r) => !r.capacity || nodeCapacityUrl(r.url), 'Invalid node capacity URL'),
  base.extend({
    type: z.literal('kubeobject'),
    url: clusterOrigin,
    bearer: secretRef,
    target: objectTarget,
  }),
  service.extend({
    type: z.literal('kubernetes'),
    image: imageMapping.optional(),
    namespace: slug,
    deployment: z.string().regex(/^[a-z0-9][a-z0-9.-]{0,252}$/),
  }),
  service
    .extend({
      type: z.literal('prometheus'),
      query: z.string().min(1).max(1200).optional(),
      window: prometheusWindow.optional(),
      ...metricComparison,
    })
    .refine(
      (r) => (r.window ? r.query === undefined && prometheusBase(r.url) : !!r.query?.trim()),
      'Select an instant query or a continuous metric window',
    ),
  service.extend({
    type: z.literal('loki'),
    query: z.string().min(1).max(1200),
    windowMinutes: z.number().int().min(1).max(1440).default(15),
    maxLines: z.number().int().min(0).max(999).default(0),
  }),
  tlsDatabase.extend({ type: z.literal('mysql'), port: port.default(3306) }),
  tlsDatabase.extend({
    type: z.literal('redis'),
    port: port.default(6379),
    user: tlsDatabase.shape.user.refine((v) => v !== 'default', 'Expected a dedicated ACL user'),
  }),
  base.extend({
    type: z.literal('postgres'),
    host: label,
    port: z.number().int().min(1).max(65535).default(5432),
    database: label,
    user: label,
    password: secretRef,
  }),
])
const target = name.extend({ production: z.boolean(), checks: z.array(slug).min(1).max(20) })
const environment = z.discriminatedUnion('delivery', [
  target.extend({ delivery: z.literal('manual') }),
  target.extend({
    delivery: z.literal('webhook'),
    url: endpoint,
    signingKey: secretRef,
    receiptKey: secretRef,
  }),
])
const bot = z.discriminatedUnion('provider', [
  z.strictObject({ provider: z.literal('enterprise'), key: secretRef, url: draftEndpoint }),
  z.strictObject({ provider: z.literal('ark'), key: secretRef, model: label }),
  z.strictObject({
    provider: z.literal('bailian'),
    key: secretRef,
    model: label,
    workspace: slug,
    region: z
      .enum(['cn-beijing', 'us-east-1', 'ap-southeast-1', 'ap-northeast-1'])
      .default('cn-beijing'),
  }),
])
const subscription = name.extend({
  url: endpoint,
  signingKey: secretRef,
  events: z.array(z.enum(pluginGroups)).min(1),
})
const projectSchema = z.strictObject({
  id: projectKey,
  name: label,
  localInvitations: z.boolean().optional(),
  separateReviews: z.boolean().default(false),
  requirePrototype: z.boolean().default(false),
  members: z.array(name.extend({ roles: z.array(z.enum(permissions)).min(1) })).min(1),
  jira: z
    .strictObject({
      secret: secretRef,
      feedback: comment.extend({ cloudId: z.uuid() }).optional(),
      site: z.string().regex(/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.atlassian\.net$/),
      projectId: z.string().regex(/^[1-9]\d{0,19}$/),
      projectKey: z.string().regex(/^[A-Z][A-Z0-9_]{1,31}$/),
      label: z.string().regex(/^[\w.-]{1,100}$/),
    })
    .optional(),
  gitlab: z
    .strictObject({
      secret: secretRef,
      feedback: comment.optional(),
      projectId: z.int().positive(),
      projectUrl: gitlabProjectUrl,
      replies: gitlabReplyPolicy.safeExtend({ token: secretRef }).optional(),
    })
    .refine(
      (link) =>
        !link.replies ||
        (gitlabGraphqlInt.safeParse(link.projectId).success &&
          !!link.feedback === !!link.replies.serviceId),
      'GitLab reply verification requires a supported project and distinct reader and feedback accounts',
    )
    .optional(),
  github: z
    .strictObject({
      secret: secretRef,
      feedback: comment.optional(),
      replies: githubReplyPolicy.optional(),
      repository: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
    })
    .refine(
      (link) => !link.feedback || !link.replies || !!link.replies.serviceId,
      'Feedback requires an excluded service account for inbound replies',
    )
    .optional(),
  intakeKey: secretRef.optional(),
  runnerKey: secretRef.optional(),
  runnerPolicy: z
    .strictObject({
      engines: z
        .array(z.enum(engines))
        .min(1)
        .max(2)
        .default([...engines]),
      readOnly: z.boolean().default(false),
      dailyStarts: z.int().min(1).max(100_000).optional(),
      monthlyStarts: z.int().min(1).max(3_100_000).optional(),
    })
    .optional(),
  alertKey: secretRef.optional(),
  metricsKey: secretRef.optional(),
  auditKey: secretRef.optional(),
  quality: z
    .strictObject({
      key: secretRef,
      source: z.string().regex(/^(?:https:\/\/|\/|urn:)[^\s?#]{1,168}$/),
      package: z.string().regex(packagePattern),
      required: z.array(slug).min(1).max(30),
      requireRunnerTree: z.boolean().optional(),
      merge: mergeTarget.extend({ token: secretRef }).refine(validProject).optional(),
    })
    .optional(),
  feishu: chat
    .extend({ feedback: replyChat.optional(), replies: feishuReplyPolicy.optional() })
    .refine(
      (link) =>
        !link.replies || link.replies.conversations.every((id) => link.conversations.includes(id)),
      'Replies require authorized conversations',
    )
    .optional(),
  dingtalk: chat
    .extend({
      feedback: replyChat
        .extend({ robotCode: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/) })
        .optional(),
    })
    .optional(),
  wecom: wecomScope.safeExtend({ secret: secretRef }).optional(),
  bot: bot.optional(),
  resources: z.array(resource).default([]),
  dependencies: z
    .array(z.strictObject({ id: slug, dependsOn: z.array(slug).min(1).max(50) }))
    .max(500)
    .optional(),
  monitors: z.array(monitorRule).max(200).optional(),
  environments: z.array(environment).default([]),
  promotionPath: z.array(slug).min(2).max(6).optional(),
  subscriptions: z.array(subscription).default([]),
})
export type Project = z.infer<typeof projectSchema>
export type ResourceConfig = z.infer<typeof resource>
export type Target = z.infer<typeof environment>
export function independentHttp(
  project: Project,
  resource: Extract<ResourceConfig, { type: 'http' }>,
) {
  const controls = project.environments.flatMap((e) => (e.delivery === 'webhook' ? [e.url] : []))
  const runtime = project.resources.flatMap((r) => (r.type === 'runtime' ? [r.url] : []))
  if (!separateBusinessUrl(resource.url, [...controls, ...runtime])) return false
  const origin = new URL(resource.url).origin
  return !project.resources.some(
    (r) => (r.type === 'kubernetes' || r.type === 'kubeobject') && new URL(r.url).origin === origin,
  )
}
export function businessIssue(project: Project, target: Target) {
  if (!target.production && !boundRuntime(project, target.id)) return
  const found = project.resources.some(
    (r) =>
      r.type === 'http' &&
      r.environment === target.id &&
      target.checks.includes(r.id) &&
      (!target.production || businessRule.safeParse(r.acceptance).success) &&
      independentHttp(project, r),
  )
  if (!found)
    return (
      '环境 ' +
      target.id +
      ' 缺少独立业务检查。' +
      (target.production
        ? '请在 HTTP 检查中设置 JSON 字段或纯文本匹配，并加入该环境。'
        : '请添加同环境的独立 HTTP 检查。')
    )
}
export function pathBusinessIssue(project: Project, environment: string) {
  for (const id of new Set([environment, ...(project.promotionPath ?? [])])) {
    const target = project.environments.find((e) => e.id === id)
    if (!target) return '环境 ' + id + ' 未配置，请核对发布路径。'
    const issue = businessIssue(project, target)
    if (issue) return issue
  }
}
// Older instances may already have an in-flight release. Keep the original read constraint
// so operators can receive results and approve rollback before changing the deployment policy.
function legacyCompanion(
  resource: ResourceConfig,
  runtime: Extract<ResourceConfig, { type: 'runtime' }>,
) {
  return (
    resource.environment === runtime.environment &&
    resource.type !== 'runtime' &&
    resource.type !== 'tls' &&
    resource.type !== 'dns' &&
    resource.type !== 'kubeobject' &&
    (!('url' in resource) || resource.url !== runtime.url)
  )
}
export function boundRuntime(project: Project, environment: string) {
  const resource = project.resources.find(
    (r) => r.environment === environment && r.type === 'runtime',
  )
  return resource?.type === 'runtime' ? resource : undefined
}
export function boundImage(project: Project, environment: string): ImageTarget | undefined {
  const resource = project.resources.find(
    (r) => r.environment === environment && r.type === 'kubernetes' && r.image,
  )
  if (resource?.type !== 'kubernetes' || !resource.image || !project.quality) return
  return imageBinding.parse({
    ...resource.image,
    namespace: resource.namespace,
    deployment: resource.deployment,
    package: project.quality.package,
  })
}
export type Subscription = z.infer<typeof subscription>
// Keep existing actor IDs stable. A new actor outside the user ID alphabet cannot
// invalidate an existing personal account on upgrade.
export const channelActor = (source: (typeof channelSources)[number]) =>
  source === 'wecom' ? 'channel:wecom' : 'channel-' + source
const machineActors = new Set([
  'alertmanager',
  'system-runner',
  'system-ci',
  'system-monitor',
  'pipeline',
  'recovery',
  ...channelSources.map(channelActor),
])
export const configuration = z.strictObject({
  users: z
    .array(
      z
        .strictObject({
          id: slug.refine((id) => !machineActors.has(id)),
          key: secretRef.optional(),
          subject: z.string().min(1).max(255).optional(),
        })
        .refine((user) => Boolean(user.key) !== Boolean(user.subject)),
    )
    .min(1),
  oidc: z
    .strictObject({
      name: z.string().trim().min(1).max(48),
      issuer: endpoint.refine((value) => {
        const url = new URL(value)
        return url.protocol === 'https:' && !url.search && !url.pathname.includes('/.well-known/')
      }),
      clientId: z.string().trim().min(1).max(512),
      secret: secretRef,
      method: z.enum(['client_secret_basic', 'client_secret_post']).default('client_secret_basic'),
    })
    .optional(),
  projects: z.array(projectSchema).min(1),
})
export type SecretReader = (name: string) => string
export type Config = z.infer<typeof configuration> & { secret: SecretReader }
export function readSecret(name: string): string {
  const file = process.env[name + '_FILE']
  if (file && process.env[name]) throw Error('Ambiguous secret source for ' + name)
  const value = file ? readFileSync(file, 'utf8').trim() : process.env[name]
  if (!value?.trim() || /[\r\n]/.test(value)) throw Error('Missing or invalid secret ' + name)
  return value.trim()
}

export function digest(value: string | Buffer) {
  return createHash('sha256').update(value).digest('hex')
}
export function sameToken(actual: string | undefined, expected: string) {
  return (
    !!actual &&
    !!expected &&
    timingSafeEqual(Buffer.from(digest(actual), 'hex'), Buffer.from(digest(expected), 'hex'))
  )
}
function unique(ids: string[], name: string) {
  if (ids.length !== new Set(ids).size) throw Error('Duplicate ' + name)
}
function ids(rows: { id: string }[]) {
  return rows.map((row) => row.id)
}
export function loadConfig(input: unknown, read: SecretReader = readSecret): Config {
  const result = configuration.safeParse(input)
  if (!result.success)
    throw Error(
      'Invalid config fields: ' +
        result.error.issues.map((issue) => issue.path.join('.')).join(', '),
    )
  const { users, projects, oidc } = result.data
  unique(ids(users), 'user')
  unique(ids(projects), 'project')
  // Resolve once. Never put values on the enumerable configuration object.
  const secrets = new Map<string, string>()
  const secret = (key: string) => {
    if (!secrets.has(key)) throw Error('Unknown secret reference ' + key)
    return secrets.get(key)!
  }
  const restricted: string[] = []
  const upstream = new Set<string>()
  const count = new Map<string, number>()
  function register(key: string | undefined, privateKey = true) {
    if (!key) return
    const value = secrets.get(key) ?? read(key)
    if (!value || /[\r\n]/.test(value) || (privateKey && value.length < 32))
      throw Error('Invalid secret for ' + key)
    secrets.set(key, value)
    count.set(value, (count.get(value) ?? 0) + 1)
    if (privateKey) restricted.push(value)
    else upstream.add(value)
  }
  const subjects = users.flatMap((user) => (user.subject ? [user.subject] : []))
  unique(subjects, 'OIDC subject')
  if (Boolean(subjects.length) !== Boolean(oidc))
    throw Error('OIDC requires one issuer and at least one mapped subject')
  register(oidc?.secret, false)
  users.forEach((user) => register(user.key))
  const apps: string[] = []
  const mergeCredentials: string[] = []
  const replyCredentials: string[] = []
  const gitlabReaders: string[] = []
  const wecomCredentials: string[] = []
  const draftCredentials: string[] = []
  for (const project of projects) {
    unique(ids(project.members), 'membership')
    unique(ids(project.resources), 'resource')
    unique(ids(project.dependencies ?? []), 'resource dependency')
    const registered = new Set(ids(project.resources))
    for (const row of project.dependencies ?? []) {
      unique(row.dependsOn, 'dependency target')
      if (
        !registered.has(row.id) ||
        row.dependsOn.some((id) => id === row.id || !registered.has(id))
      )
        throw Error('Dependencies require distinct registered resources in this project')
    }
    unique(ids(project.monitors ?? []), 'monitor')
    for (const rule of project.monitors ?? []) {
      if (!project.resources.some((r) => r.id === rule.id))
        throw Error('Monitor requires a registered resource')
    }
    unique(ids(project.environments), 'environment')
    unique(ids(project.subscriptions), 'subscription')
    if (!project.members.every((member) => users.some((user) => user.id === member.id)))
      throw Error('Unknown project member')
    if (!project.members.some((member) => allowed(member, 'admin')))
      throw Error('Project has no administrator')
    for (const key of [
      project.runnerKey,
      project.intakeKey,
      project.alertKey,
      project.metricsKey,
      project.auditKey,
      project.quality?.key,
      project.github?.secret,
      project.gitlab?.secret,
      project.jira?.secret,
    ])
      register(key)
    for (const link of [project.github, project.gitlab, project.jira]) {
      if (!link?.feedback) continue
      register(link.feedback.token, false)
      const value = secret(link.feedback.token)
      if (!/^[\x21-\x7e]{8,8192}$/.test(value))
        throw Error('Invalid service token for issue comments')
      replyCredentials.push(value)
    }
    if (project.gitlab) {
      const token = secret(project.gitlab.secret)
      if (!token.startsWith('whsec_') || !z.base64().safeParse(token.slice(6)).success)
        throw Error('Invalid GitLab signing token for ' + project.gitlab.secret)
      if (project.gitlab.replies) {
        if (Buffer.from(token.slice(6), 'base64').length !== 32)
          throw Error('GitLab reply webhooks require a 32-byte signing key')
        const { token: key } = project.gitlab.replies
        register(key, false)
        const value = secret(key)
        if (value.length > 8192 || !/^[A-Za-z0-9._~+/-]{8,}={0,2}$/.test(value))
          throw Error('Invalid read token for GitLab replies')
        gitlabReaders.push(value)
      }
    }
    if (project.runnerPolicy) unique(project.runnerPolicy.engines, 'official SDK engine')
    if (project.quality?.merge) {
      const { token } = project.quality.merge
      register(token, false)
      const value = secret(token)
      if (!/^[\x21-\x7e]{8,8192}$/.test(value))
        throw Error('Invalid read token for merge verification')
      mergeCredentials.push(value)
    }
    if (project.quality) unique(project.quality.required, 'build check')
    const path = project.promotionPath
    if (path) {
      if (!project.quality) throw Error('A promotion path requires build checks')
      unique(path, 'promotion environment')
      for (const [index, id] of path.entries()) {
        const target = project.environments.find((env) => env.id === id)
        if (!target) throw Error('Unknown environment in promotion path')
        if (target.production && index !== path.length - 1)
          throw Error('Production must come last in promotion path')
      }
    }
    for (const type of ['feishu', 'dingtalk'] as const)
      if (project[type]) {
        const link = project[type]
        if (link.feedback) {
          unique(link.feedback.conversations, 'feedback conversation')
          if (!link.feedback.conversations.every((id) => link.conversations.includes(id)))
            throw Error('Feedback must use authorized incoming conversations')
        }
        register(project[type].secret, false)
        apps.push(type + '/' + project[type].appId)
      }
    if (project.wecom) {
      const { botId, secret: key, corpId } = project.wecom
      register(key, false)
      const value = secret(key)
      if (!/^[\x21-\x7e]{8,4096}$/.test(value) || value === botId || value === corpId)
        throw Error('Invalid WeCom bot secret')
      apps.push('wecom/' + botId)
      wecomCredentials.push(value)
    }
    register(project.bot?.key, false)
    if (project.bot?.provider === 'enterprise') {
      const value = secret(project.bot.key)
      if (value.length > 4096 || !/^[-A-Za-z0-9._~+/]{32,}=*$/.test(value))
        throw Error('Invalid enterprise draft token')
      draftCredentials.push(value)
    }
    const mapped = new Set<string>()
    for (const r of project.resources) {
      if (r.type === 'runtime') {
        register(r.bearer)
        const target = project.environments.find((env) => env.id === r.environment)
        if (
          target?.delivery !== 'webhook' ||
          target.url === r.url ||
          project.quality?.package !== r.target.package ||
          !target.checks.includes(r.id) ||
          !project.resources.some(
            (other) => target.checks.includes(other.id) && legacyCompanion(other, r),
          )
        )
          throw Error(
            'Runtime requires a matching CI package, separate status endpoint and independent check in a webhook environment',
          )
        if (mapped.has(r.environment)) throw Error('One managed target per environment')
        mapped.add(r.environment)
        continue
      }
      if (r.type === 'http' && r.acceptance && !independentHttp(project, r))
        throw Error(
          'Use a business endpoint independent of deployment, status and Kubernetes control paths',
        )
      if (r.type === 'dns' || r.type === 'tls') continue
      register('password' in r ? r.password : r.bearer, false)
      if (r.type !== 'kubernetes' || !r.image) continue
      const target = project.environments.find((env) => env.id === r.environment)
      if (
        !project.quality ||
        !r.bearer ||
        target?.delivery !== 'webhook' ||
        !target.checks.includes(r.id)
      )
        throw Error('Image checks require CI, a read token and a checked webhook environment')
      if (mapped.has(r.environment)) throw Error('One image binding per environment')
      mapped.add(r.environment)
      boundImage(project, r.environment)
    }
    for (const target of project.environments) {
      unique(target.checks, 'health check')
      if (
        !target.checks.every((id) =>
          project.resources.some((r) => r.id === id && r.environment === target.id),
        )
      )
        throw Error('Missing or cross-environment check')
      if (target.production && target.delivery !== 'webhook')
        throw Error('Production requires a pipeline receipt')
      if (target.delivery === 'webhook') {
        register(target.signingKey)
        register(target.receiptKey)
      }
    }
    for (const sub of project.subscriptions) register(sub.signingKey)
  }
  if (mergeCredentials.some((v) => count.get(v) !== 1))
    throw Error('Merge read tokens must be dedicated to one project')
  if (draftCredentials.some((v) => count.get(v) !== 1))
    throw Error('Draft tokens must be dedicated to one service')
  if (gitlabReaders.some((v) => count.get(v) !== 1))
    throw Error('GitLab read tokens must be dedicated to one project and purpose')
  if (replyCredentials.some((v) => count.get(v) !== 1))
    throw Error('Feedback tokens must be dedicated to one service')
  if (wecomCredentials.some((v) => count.get(v) !== 1))
    throw Error('WeCom bot credentials must be dedicated to one service')
  unique(apps, 'chat application')
  unique(restricted, 'authority credential')
  if (restricted.some((value) => upstream.has(value)))
    throw Error('Authority used as an upstream secret')
  return { users, projects, secret, oidc }
}
export function getProject(config: Config, id: string): Project {
  return config.projects.find((p) => p.id === id) ?? notFound()
}
export function getMember(project: Project, id: string): Member {
  return project.members.find((member) => member.id === id) ?? notFound()
}
export function authorize(member: Member, ...roles: Permission[]) {
  if (!allowed(member, ...roles)) forbidden()
}
