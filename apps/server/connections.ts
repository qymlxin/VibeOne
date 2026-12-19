import {
  businessFromPlan,
  capacityFromPlan,
  windowFromPlan,
  requireWindowChoice,
  items,
  githubReplies,
  gitlabReplies,
  feishuReplies,
  normalizePlan,
  targetFromPlan,
  type ConnectionInventory,
  type Credential,
  type Draft,
  type Installed,
  type PlanReview,
} from '../../packages/contracts/connections.ts'
import { businessLabel, templateFor, type Inputs } from '../../packages/contracts/catalog.ts'
import { objectLabels } from '../../packages/contracts/kube-objects.ts'
import { dnsRecord } from '../../packages/contracts/domain-health.ts'
import { monitorRule } from '../../packages/contracts/monitor.ts'
import { runtimeBinding } from '../../packages/contracts/runtime.ts'
import { wecomFields } from '../../packages/contracts/wecom-scope.ts'
import type { Project, ResourceConfig } from './config.ts'
import {
  authorize,
  digest,
  loadConfig,
  pluginGroups,
  businessIssue,
  independentHttp,
} from './config.ts'
import type { Context } from './context.ts'
import { Problem, requireThat } from './errors.ts'

const toggles = {
  intake: 'intakeKey',
  alerts: 'alertKey',
  metrics: 'metricsKey',
  audit: 'auditKey',
} as const
const single = {
  ...toggles,
  runner: 'runnerKey',
  quality: 'quality',
  promotion: 'promotionPath',
  github: 'github',
  gitlab: 'gitlab',
  jira: 'jira',
  feishu: 'feishu',
  dingtalk: 'dingtalk',
  wecom: 'wecom',
  bot: 'bot',
} as const
export function connectionInventory(project: Project): ConnectionInventory {
  const installed: Installed[] = []
  const add = (kind: string, key = kind, label = templateFor(kind)!.title) =>
    installed.push({ key, kind, label })
  add('security', 'security', '评审与原型规则')
  for (const [kind, field] of Object.entries(single)) {
    if (project[field]) add(kind)
  }
  for (const e of project.environments)
    add(e.delivery, 'environment/' + e.id, e.name + ' · ' + e.id)
  for (const r of project.resources) {
    const windowSeconds = r.type === 'prometheus' ? r.window?.seconds : undefined
    const checksMount = r.type === 'node' && !!r.capacity
    installed.push({
      kind: r.type,
      key: 'resource/' + r.id,
      label:
        r.name +
        ' · ' +
        r.id +
        (r.type === 'kubeobject' ? ' · ' + objectLabels[r.target.kind] : '') +
        (r.type === 'http' ? ' · ' + businessLabel(r.acceptance?.kind) : '') +
        (r.type === 'node' ? (checksMount ? ' · 内存和挂载点' : ' · 仅内存') : '') +
        (r.type === 'prometheus'
          ? windowSeconds
            ? ' · 连续 ' + windowSeconds + ' 秒'
            : ' · 瞬时'
          : ''),
      ...(windowSeconds ? { windowSeconds } : {}),
      ...(checksMount ? { checksMount: true } : {}),
    })
  }
  for (const rule of project.dependencies ?? [])
    installed.push({
      kind: 'dependency',
      key: 'dependency/' + rule.id,
      label: rule.id + ' · ' + rule.dependsOn.length + ' 项直接依赖',
      dependsOn: rule.dependsOn,
    })
  for (const rule of project.monitors ?? [])
    add('monitor', 'monitor/' + rule.id, rule.id + ' · ' + rule.interval + ' 秒')
  for (const sub of project.subscriptions)
    add('subscription', 'subscription/' + sub.id, sub.name + ' · ' + sub.id)
  // Dynamic invitations never change the credential trust policy or appear in this inventory.
  const { members: _members, ...persistent } = project
  return {
    project: project.id,
    revision: digest(JSON.stringify(persistent)),
    installed,
    ...(project.quality ? { ciPackage: project.quality.package } : {}),
  }
}
function drop(project: Project, row: Draft) {
  const [group, id] = row.key.split('/')
  switch (group) {
    case 'dependency':
      project.dependencies = project.dependencies?.filter((r) => r.id !== id)
      return
    case 'monitor':
      project.monitors = project.monitors?.filter((r) => r.id !== id)
      return
    case 'resource':
      project.resources = project.resources.filter((r) => r.id !== id)
      return
    case 'environment':
      project.environments = project.environments.filter((e) => e.id !== id)
      return
    case 'subscription':
      project.subscriptions = project.subscriptions.filter((s) => s.id !== id)
      return
    case 'security':
      return
    case 'runner':
      delete project.runnerPolicy
      delete project.runnerKey
      return
    default: {
      const field = single[row.kind as keyof typeof single]
      if (!field) throw Error('接入项类型无效。')
      delete project[field]
    }
  }
}
type Reference = (purpose: string, source?: Credential['source'], previous?: string) => string
function resource(kind: string, v: Inputs, key: Reference): ResourceConfig {
  const base = { id: v.id!, name: v.name!, environment: v.environment!, owner: v.owner! }
  if (kind === 'kubeobject')
    return {
      ...base,
      type: kind,
      url: v.url!,
      target: targetFromPlan(v),
      bearer: key('READ', 'operator'),
    }
  if (kind === 'tls') return { ...base, type: kind, host: v.host!, minDays: Number(v.minDays) }
  if (kind === 'dns')
    return {
      ...base,
      type: kind,
      host: v.host!,
      record: dnsRecord.parse(v.record),
      expected: items(v.expected),
    }
  if (kind === 'mysql' || kind === 'redis')
    return {
      ...base,
      type: kind,
      host: v.host!,
      port: Number(v.port),
      user: v.user!,
      password: key('PASSWORD', 'operator'),
    }
  if (kind === 'postgres')
    return {
      ...base,
      type: kind,
      host: v.host!,
      port: Number(v.port),
      database: v.database!,
      user: v.user!,
      password: key('PASSWORD', 'operator'),
    }
  if (kind === 'runtime')
    return {
      ...base,
      type: kind,
      url: v.url!,
      bearer: key('READ'),
      target: runtimeBinding.parse({
        kind: v.engine,
        name: v.service,
        scope: v.scope,
        profile: v.profile,
        package: v.package,
      }),
    }
  const service = {
    ...base,
    url: v.url!,
    ...(v.auth === 'yes' ? { bearer: key('TOKEN', 'operator') } : {}),
  }
  switch (kind) {
    case 'http': {
      const acceptance = businessFromPlan(v)
      return { ...service, type: kind, ...(acceptance ? { acceptance } : {}) }
    }
    case 'node': {
      const capacity = capacityFromPlan(v)
      return { ...service, type: kind, ...(capacity ? { capacity } : {}) }
    }
    case 'search':
      return {
        ...service,
        type: kind,
        bearer: key('TOKEN', 'operator'),
        scheme: v.scheme as 'Bearer' | 'ApiKey',
        minimum: v.minimum as 'green' | 'yellow',
      }
    case 'tempo':
      return {
        ...service,
        type: kind,
        bearer: key('TOKEN', 'operator'),
        ...(v.tenant ? { tenant: v.tenant } : {}),
        query: v.query!,
        windowMinutes: Number(v.windowMinutes),
        maxTraces: Number(v.maxTraces),
      }
    case 'prometheus': {
      const window = windowFromPlan(v)
      return {
        ...service,
        type: kind,
        ...(window ? { window } : { query: v.query! }),
        operator: v.operator as 'gte' | 'lte',
        threshold: Number(v.threshold),
      }
    }
    case 'loki':
      return {
        ...service,
        type: kind,
        query: v.query!,
        windowMinutes: Number(v.windowMinutes),
        maxLines: Number(v.maxLines),
      }
    case 'kubernetes':
      return {
        ...service,
        type: kind,
        namespace: v.namespace!,
        deployment: v.deployment!,
        ...(v.pinned === 'yes'
          ? { image: { uid: v.uid!, container: v.container!, repository: v.repository! } }
          : {}),
      }
    default:
      throw Error('不支持的资源类型。')
  }
}
function write(project: Project, row: Draft, key: Reference) {
  const { values: v, kind } = row
  const feedback = v.feedback === 'yes'
  const comment = () => (feedback ? { feedback: { token: key('COMMENT', 'operator') } } : {})
  switch (kind) {
    case 'dependency': {
      ;(project.dependencies ??= []).push({ id: v.id!, dependsOn: items(v.dependsOn) })
      break
    }
    case 'monitor': {
      const rule = monitorRule.parse({
        id: v.id,
        interval: Number(v.interval),
        failures: Number(v.failures),
        recoveries: Number(v.recoveries),
        severity: v.severity,
      })
      ;(project.monitors ??= []).push(rule)
      break
    }
    case 'security':
      project.requirePrototype = v.requirePrototype === 'yes'
      project.separateReviews = v.separateReviews === 'yes'
      break
    case 'github':
      project.github = {
        repository: v.repository!,
        secret: key('SIGN'),
        ...comment(),
        ...githubReplies(v),
      }
      break
    case 'gitlab': {
      const policy = gitlabReplies(v)
      project.gitlab = {
        projectId: Number(v.projectId),
        projectUrl: v.projectUrl!,
        secret: key('GITLAB'),
        ...comment(),
        ...(policy ? { replies: { ...policy, token: key('VERIFY', 'operator') } } : {}),
      }
      break
    }
    case 'jira':
      project.jira = {
        projectId: v.projectId!,
        projectKey: v.projectKey!,
        site: v.site!,
        label: v.label!,
        secret: key('SIGN'),
        ...(feedback
          ? { feedback: { cloudId: v.cloudId!, token: key('COMMENT', 'operator') } }
          : {}),
      }
      break
    case 'wecom':
      project.wecom = { ...wecomFields(v), secret: key('APP', 'operator') }
      break
    case 'feishu':
    case 'dingtalk': {
      const base = {
        appId: v.appId!,
        conversations: items(v.conversations),
        secret: key('APP', 'operator'),
      }
      const conversations = items(v.replyTo)
      if (kind === 'feishu')
        project.feishu = {
          ...base,
          ...(feedback ? { feedback: { conversations } } : {}),
          ...feishuReplies(v),
        }
      else
        project.dingtalk = {
          ...base,
          ...(feedback ? { feedback: { conversations, robotCode: v.robot! } } : {}),
        }
      break
    }
    case 'bot': {
      if (v.provider === 'enterprise') {
        project.bot = { provider: 'enterprise', url: v.url!, key: key('API', 'operator') }
        break
      }
      const base = { model: v.model!, key: key('API', 'operator') }
      project.bot =
        v.provider === 'ark'
          ? { ...base, provider: 'ark' }
          : {
              ...base,
              provider: 'bailian',
              workspace: v.workspace!,
              region: v.region as Extract<Project['bot'], { provider: 'bailian' }>['region'],
            }
      break
    }
    case 'intake':
    case 'metrics':
    case 'audit':
    case 'alerts':
      project[toggles[kind]] = key('ACCESS')
      break
    case 'runner':
      project.runnerKey = project.runnerKey
        ? key('ACCESS', 'preserved', project.runnerKey)
        : key('ACCESS')
      project.runnerPolicy = {
        engines: items(v.engines) as ('codex' | 'claude')[],
        readOnly: v.readOnly === 'yes',
        ...(v.dailyStarts ? { dailyStarts: Number(v.dailyStarts) } : {}),
        ...(v.monthlyStarts ? { monthlyStarts: Number(v.monthlyStarts) } : {}),
      }
      break
    case 'quality':
      project.quality = {
        source: v.source!,
        package: v.package!,
        required: items(v.required),
        requireRunnerTree: v.requireRunnerTree === 'yes',
        key: key('BUILD'),
        ...(v.requireMerge === 'yes'
          ? {
              merge: {
                provider: v.forge as 'github' | 'gitlab',
                projectId: Number(v.repositoryId),
                projectUrl: v.repositoryUrl!,
                branch: v.branch!,
                token: key('MERGE_READ', 'operator'),
              },
            }
          : {}),
      }
      break
    case 'promotion':
      project.promotionPath = items(v.path)
      break
    case 'manual':
    case 'webhook': {
      const base = { id: v.id!, name: v.name!, checks: items(v.checks) }
      project.environments.push(
        kind === 'manual'
          ? { ...base, delivery: 'manual', production: false }
          : {
              ...base,
              delivery: 'webhook',
              production: v.production === 'yes',
              url: v.url!,
              signingKey: key('SIGN'),
              receiptKey: key('RECEIPT'),
            },
      )
      break
    }
    case 'subscription':
      project.subscriptions.push({
        id: v.id!,
        name: v.name!,
        events: items(v.events) as (typeof pluginGroups)[number][],
        url: v.url!,
        signingKey: key('SIGN'),
      })
      break
    default:
      project.resources.push(resource(kind, v, key))
  }
}
function problems(p: Project, previous: Project, changes: Draft[]) {
  const keys = new Set(changes.map((c) => c.key))
  const issues: string[] = []
  const targets = new Set(p.resources.map((r) => r.id))
  for (const rule of p.dependencies ?? []) {
    const missing = [rule.id, ...rule.dependsOn].filter((id) => !targets.has(id))
    if (missing.length)
      issues.push(
        '资源依赖 ' + rule.id + ' 缺少 ' + missing.join('、') + '。请添加资源或同时移除该关系。',
      )
  }
  for (const rule of p.monitors ?? [])
    if (!p.resources.some((r) => r.id === rule.id))
      issues.push('定时巡检找不到资源 ' + rule.id + '，请先添加资源或同时移除该规则。')
  if (p.quality?.requireRunnerTree && (!p.runnerKey || p.runnerPolicy?.readOnly))
    issues.push('核对源码树需要开启可写的编码执行器。')
  if (p.promotionPath) {
    if (!p.quality) issues.push('环境晋级需要配置持续集成。')
    for (const [index, id] of p.promotionPath.entries()) {
      const env = p.environments.find((e) => e.id === id)
      if (!env) issues.push('晋级路径找不到环境 ' + id + '。')
      else if (env.production && index !== p.promotionPath.length - 1)
        issues.push('生产环境 ' + id + ' 只能位于晋级路径末尾。')
    }
  }
  for (const env of p.environments) {
    const issue = businessIssue(p, env)
    const prior = previous.environments.find((e) => e.id === env.id)
    if (
      issue &&
      (!prior ||
        !businessIssue(previous, prior) ||
        keys.has('environment/' + env.id) ||
        env.checks.some((id) => keys.has('resource/' + id)) ||
        (keys.has('promotion') && p.promotionPath?.includes(env.id)))
    )
      issues.push(issue)
    for (const id of env.checks)
      if (!p.resources.some((r) => r.id === id && r.environment === env.id))
        issues.push('环境 ' + env.id + ' 缺少同环境检查项 ' + id + '。')
  }
  const occupied = new Set<string>()
  for (const resource of p.resources) {
    if (resource.type === 'http' && resource.acceptance && !independentHttp(p, resource))
      issues.push('资源 ' + resource.id + ' 需独立于下发、状态查询和 Kubernetes 控制面地址。')
    if (resource.type !== 'runtime' && (resource.type !== 'kubernetes' || !resource.image)) continue
    const env = p.environments.find((e) => e.id === resource.environment)
    if (!env || env.delivery !== 'webhook' || !env.checks.includes(resource.id) || !resource.bearer)
      issues.push(
        '请为 ' +
          resource.id +
          ' 配置只读令牌，并加入签名环境 ' +
          resource.environment +
          ' 的检查项。',
      )
    if (
      !p.quality ||
      (resource.type === 'runtime' && resource.target.package !== p.quality.package)
    )
      issues.push('请为 ' + resource.id + ' 配置包名匹配的持续集成。')
    if (occupied.has(resource.environment)) issues.push('同一环境只能绑定一个部署目标。')
    occupied.add(resource.environment)
    if (resource.type === 'runtime' && env?.delivery === 'webhook' && env.url === resource.url)
      issues.push('环境 ' + env.id + ' 需要独立业务检查和分开的读写地址。')
  }
  return [...new Set(issues)]
}
export function compileConnections(
  project: Project,
  input: unknown,
  available: (name: string) => string = (name) => name,
) {
  const plan = normalizePlan(input),
    inventory = connectionInventory(project)
  if (plan.project !== project.id) throw Error('接入方案属于其他项目。')
  if (plan.revision !== 'new' && plan.revision !== inventory.revision)
    throw Error('配置版次已变化，请刷新并重新核对。')
  const updated = structuredClone(project)
  const credentials: Credential[] = []
  for (const row of plan.changes) {
    const prior = inventory.installed.find((i) => i.key === row.key)
    if (row.action === 'add' ? !!prior : prior?.kind !== row.kind)
      throw Error('变更与已接入状态不符，请刷新后重试。')
    if (row.action === 'remove') {
      drop(updated, row)
      continue
    }
    requireWindowChoice(row, prior)
    if (prior?.checksMount && row.action === 'replace' && !row.values.checkMount)
      throw Error('替换已启用挂载点检查的资源时，请明确选择检查范围。')
    if (row.action === 'replace' && row.kind !== 'runner') drop(updated, row)
    const fingerprint = digest(JSON.stringify([project.id, plan.revision, row]))
      .slice(0, 16)
      .toUpperCase()
    const key: Reference = (purpose, source = 'generated', previous) => {
      const reference = ['VO', project.id, row.kind.toUpperCase(), purpose, fingerprint].join('_')
      const name = previous ?? (source === 'generated' ? available(reference) : reference)
      credentials.push({
        name,
        purpose: [templateFor(row.kind)!.title, row.values.id, purpose].filter(Boolean).join(' · '),
        source,
      })
      return name
    }
    write(updated, row, key)
  }
  const issues = problems(updated, project, plan.changes)
  for (const row of plan.changes)
    if (
      row.kind === 'kubernetes' &&
      row.values.package &&
      row.values.package !== updated.quality?.package
    )
      issues.push('集群接收器的包名与持续集成不一致。')
  if (!issues.length) {
    // Validate the resulting project with non-secret placeholders. Activation checks the entire instance.
    try {
      loadConfig(
        {
          users: [{ id: 'owner', key: 'DRY_RUN_OWNER' }],
          projects: [{ ...updated, members: [{ id: 'owner', name: 'Owner', roles: ['admin'] }] }],
        },
        (name) =>
          updated.gitlab?.secret === name
            ? 'whsec_' + Buffer.from(digest('preview-only/' + name), 'hex').toString('base64')
            : 'non-secret-project-plan-validation/' + name,
      )
    } catch {
      issues.push('配置未通过完整检查，请核对地址、编号、数值范围和资源绑定。')
    }
  }
  return { plan, updated, review: { issues, credentials } satisfies PlanReview }
}
export function installedConnections(ctx: Context) {
  authorize(ctx.member, 'admin')
  return connectionInventory(ctx.project)
}
export function previewConnections(ctx: Context, data: unknown): PlanReview {
  authorize(ctx.member, 'admin')
  requireThat(data, '请提供接入方案')
  try {
    const input = normalizePlan(data)
    // A fresh-project preview is stateless. No lookup by the submitted project id.
    if (input.revision === 'new') {
      const empty: Project = {
        id: input.project,
        name: input.project,
        members: [],
        separateReviews: false,
        requirePrototype: false,
        resources: [],
        environments: [],
        subscriptions: [],
      }
      return compileConnections(empty, input).review
    }
    return compileConnections(ctx.project, input).review
  } catch (err) {
    // Never return validation payloads, operator file contents or provider errors.
    throw new Problem(
      422,
      'invalid_plan',
      err instanceof Error && /^[\u4e00-\u9fff]/.test(err.message)
        ? err.message
        : '接入方案无效，请核对字段和项目。',
    )
  }
}
