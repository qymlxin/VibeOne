import { metricName, prometheusBase, prometheusWindow, seriesLabels } from './prometheus.ts'
import { mountpoint, nodeCapacity, nodeCapacityUrl } from './node-capacity.ts'
import { businessRule, businessUrl, type BusinessRule } from './business.ts'
import { clusterOrigin, objectTarget, kubeNamespace, jobWindow } from './kube-objects.ts'
import { gitlabGraphqlInt, gitlabProjectUrl, gitlabReplyPolicy } from './gitlab-replies.ts'
import { jiraTarget } from './jira-target.ts'
import { wecomFields } from './wecom-scope.ts'
import { domainName, certificateDays, dnsRecord, expectedAnswers } from './domain-health.ts'
import { mergeTarget, validProject } from './merge.ts'
import { z } from 'zod'
import { githubReplyPolicy, feishuReplyPolicy } from './source-replies.ts'
import { validDraftEndpoint } from './draft-url.ts'
import {
  catalog,
  visibleField,
  keyFor,
  templateFor,
  type Field,
  type Inputs,
  type Template,
} from './catalog.ts'
import { dnsName, packagePattern, validDigest, validRepository } from './images.ts'

const projectKey = z.string().regex(/^[A-Z][A-Z0-9]{1,11}$/)
const revision = z.string().regex(/^[a-f0-9]{64}$/)
const connectionKey = z.string().regex(/^[a-z][a-z0-9]*(?:\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,63})?$/)
const change = z.strictObject({
  key: connectionKey,
  kind: z.enum(catalog.map((f) => f.kind) as [string, ...string[]]),
  action: z.enum(['add', 'replace', 'remove']),
  values: z.record(z.string().regex(/^[a-z][a-zA-Z0-9]*$/), z.string().max(4400)),
})
export const connectionPlan = z.strictObject({
  format: z.literal('io.vibeone.connections.v1'),
  project: projectKey,
  revision: z.union([revision, z.literal('new')]),
  changes: z.array(change).min(1).max(120),
})
export type ConnectionPlan = z.infer<typeof connectionPlan>
export type Draft = z.infer<typeof change>
export type Installed = {
  key: string
  kind: string
  label: string
  dependsOn?: string[]
  checksMount?: true
  windowSeconds?: number
}
export interface ConnectionInventory {
  project: string
  revision: string
  installed: Installed[]
  ciPackage?: string
}
export type Credential = {
  name: string
  purpose: string
  source: 'generated' | 'operator' | 'preserved'
}
export type PlanReview = { issues: string[]; credentials: Credential[] }
const slug = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/
export function items(input?: string) {
  return (input ?? '')
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
}
export function githubReplies(values: Inputs) {
  if (values.receiveReplies !== 'yes') return {}
  const authors = items(values.replyAuthors)
  const result = githubReplyPolicy.safeParse({
    repositoryId: Number(values.repositoryId),
    authors: authors.map(Number),
    ...(values.replyService ? { serviceId: Number(values.replyService) } : {}),
  })
  if (!authors.every((id) => /^[1-9]\d*$/.test(id)) || !result.success)
    throw Error('请核对仓库编号和回复人数字 ID，服务账号不能作为回复人。')
  if (values.feedback === 'yes' && !result.data.serviceId)
    throw Error('同时启用回告时，请填写回告服务账号 ID。')
  return { replies: result.data }
}
export function gitlabReplies(values: Inputs) {
  if (!gitlabProjectUrl.safeParse(values.projectUrl).success)
    throw Error('请填写完整的 HTTPS 项目主页地址。')
  if (values.receiveReplies !== 'yes') return
  if (!gitlabGraphqlInt.safeParse(Number(values.projectId)).success)
    throw Error('启用评论核对时，项目 ID 须在 1 至 2147483647 之间。')
  const authors = items(values.replyAuthors)
  const result = gitlabReplyPolicy.safeParse({
    readerId: Number(values.replyReader),
    authors: authors.map(Number),
    ...(values.replyService ? { serviceId: Number(values.replyService) } : {}),
    audienceApproved: true,
  })
  if (!authors.every((id) => /^[1-9]\d*$/.test(id)) || !result.success)
    throw Error('请核对数字 ID，读取、回复和回告须使用不同账号。')
  if ((values.feedback === 'yes') !== !!result.data.serviceId)
    throw Error('同时启用回告时，请填写回告服务账号 ID。')
  if (values.replyAudience !== 'yes') throw Error('请先确认项目全体成员均有权阅读来源评论。')
  return result.data
}
export function feishuReplies(values: Inputs) {
  if (values.receiveReplies !== 'yes') return {}
  const result = feishuReplyPolicy.safeParse({ conversations: items(values.replyConversations) })
  const chats = items(values.conversations)
  if (!result.success || !result.data.conversations.every((c) => chats.includes(c)))
    throw Error('接收回复的会话必须包含在收件白名单内。')
  return { replies: result.data }
}
function serviceUrl(s: string) {
  try {
    const url = new URL(s)
    return (
      (url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) &&
      !url.username &&
      !url.password &&
      !/[?#\\\s]/.test(s) &&
      (url.href === s || url.href === s + '/')
    )
  } catch {
    return false
  }
}
function valid(f: Field, s: string) {
  if (
    s.length > (f.limit ?? (f.type === 'memo' ? 1200 : 512)) ||
    /[\0-\t\v\f\r\x0e-\x1f\x7f]/.test(s) ||
    (f.type !== 'memo' && s.includes('\n'))
  )
    return false
  if (f.type === 'check') return s === 'yes' || s === 'no'
  if (f.type === 'select') return f.options!.some(([value]) => value === s)
  if (f.type === 'multi' || f.format === 'ids' || f.format === 'labels') {
    const list = items(s)
    return (
      list.length > 0 &&
      list.length <= 100 &&
      list.length === new Set(list).size &&
      list.every((item) =>
        f.options
          ? f.options.some(([value]) => value === item)
          : f.format === 'labels'
            ? item.length <= (f.itemLimit ?? 100)
            : slug.test(item),
      )
    )
  }
  switch (f.format) {
    case 'draftUrl':
      return validDraftEndpoint(s)
    case 'url':
      return serviceUrl(s)
    case 'metric':
      return metricName.safeParse(s).success
    case 'mountpoint':
      return mountpoint.safeParse(s).success
    case 'percent':
      return /^(?:[1-9]\d?|100)$/.test(s)
    case 'integer':
      return /^(?:0|[1-9]\d{0,19})$/.test(s)
    case 'decimal':
      return /^-?(0|[1-9]\d*)(\.\d+)?$/.test(s) && Number.isFinite(Number(s))
    case 'slug':
      return slug.test(s)
    case 'domain':
      return domainName.safeParse(s).success
    case 'host':
      return dnsName(s)
    case 'digest':
      return validDigest(s)
    case 'package':
      return packagePattern.test(s)
    case 'uuid':
      return z.uuid().safeParse(s).success
    case 'repository':
      return validRepository(s)
    case 'source':
      return /^https:/.test(s) ? serviceUrl(s) : /^(?:\/(?!\/)|urn:)[^\s?#]+$/.test(s)
    case 'repo':
      return /^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}\/[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/.test(s)
    case 'scope':
      return /^[a-z0-9][a-z0-9._:/-]*(?: \/[a-zA-Z0-9._/-]*)?$/.test(s)
    default:
      return s.length <= (f.type === 'memo' ? (f.limit ?? 1200) : 100)
  }
}
export function targetFromPlan(values: Inputs) {
  return objectTarget.parse({
    kind: values.objectKind,
    namespace: values.namespace,
    name: values.objectName,
    uid: values.uid,
    ...(values.objectKind === 'Job' ? { maxAgeMinutes: Number(values.maxAgeMinutes) } : {}),
  })
}
export function windowFromPlan(v: Inputs) {
  if (v.checkWindow !== 'yes') return
  if (!v.url || !prometheusBase(v.url))
    throw Error(
      '请核对「服务地址」。使用固定 HTTPS 或回环地址，路径仅含字母、数字、点、横线、下划线和波浪线。',
    )
  if (!metricName.safeParse(v.metric).success)
    throw Error('请核对「指标名称」。填写单个指标名，不含表达式或时间范围。')
  const labels = seriesLabels.safeParse(
    (v.seriesLabels ?? '').split('\n').map((row) => {
      const eq = row.indexOf('=')
      return {
        name: eq > 0 && row[eq + 1] !== '~' ? row.slice(0, eq) : '',
        value: row.slice(eq + 1),
      }
    }),
  )
  if (!labels.success)
    throw Error('请核对「精确标签」。每行一个名称=值，名称不能重复，不含空格、引号或运算符。')
  const [seconds, gap, series] = [
    Number(v.windowSeconds),
    Number(v.maxGapSeconds),
    Number(v.expectedSeries),
  ] as const
  if (!Number.isInteger(seconds) || seconds < 15 || seconds > 3600)
    throw Error('观察窗口须为 15 至 3600 秒。')
  if (!Number.isInteger(gap) || gap < 3 || gap > 300 || gap * 3 > seconds)
    throw Error('最大采样间隔须为 3 至 300 秒，且不超过窗口的三分之一。')
  if (!Number.isInteger(series) || series < 1 || series > 32)
    throw Error('预期序列数须为 1 至 32。')
  const result = prometheusWindow.safeParse({
    metric: v.metric,
    labels: labels.data,
    seconds,
    maxGapSeconds: gap,
    expectedSeries: series,
  })
  if (!result.success) throw Error('最少样本数超过 16,384，请缩短观察窗口或减少序列。')
  return result.data
}
export function requireWindowChoice(row: Draft, installed?: Installed) {
  if (installed?.windowSeconds && row.action === 'replace' && !row.values.checkWindow)
    throw Error('替换连续检查时，请明确选择是否启用连续窗口验收。')
}
export function capacityFromPlan(v: Inputs) {
  if (v.checkMount !== 'yes') return
  if (!v.url || !nodeCapacityUrl(v.url))
    throw Error(
      '请核对「指标地址」。请使用固定 HTTPS 或回环地址，路径仅含字母、数字、点、横线、下划线和波浪线。',
    )
  return nodeCapacity.parse({
    mountpoint: v.mountpoint,
    minMemoryPercent: Number(v.minMemoryPercent),
    minSpacePercent: Number(v.minSpacePercent),
    minInodesPercent: Number(v.minInodesPercent),
  })
}
export function businessFromPlan(v: Inputs): BusinessRule | undefined {
  if (!v.assertion || v.assertion === 'none') return
  if (!v.url || !businessUrl(v.url))
    throw Error(
      '业务检查须使用固定的 HTTPS 或本机回环地址，路径仅含字母、数字、点、横线、下划线和波浪线。',
    )
  const kind = v.assertion
  let expected: string | boolean | number | undefined = kind === 'text' ? v.textValue : v.jsonValue
  if (kind === 'json' && v.valueType === 'boolean') {
    if (expected !== 'true' && expected !== 'false') throw Error('预期字段值须为 true 或 false。')
    expected = expected === 'true'
  } else if (kind === 'json' && v.valueType === 'integer') {
    if (
      !expected ||
      !/^(?:0|-?[1-9]\d*)$/.test(expected) ||
      !z.int32().safeParse(Number(expected)).success
    )
      throw Error('预期字段值须为 -2147483648 至 2147483647 的整数。')
    expected = Number(expected)
  }
  const parsed = businessRule.safeParse(
    kind === 'json' ? { kind, pointer: v.pointer, expected } : { kind, expected },
  )
  if (!parsed.success) {
    if (parsed.error.issues.some((issue) => issue.path[0] === 'pointer'))
      throw Error('请核对「JSON 字段路径」，如 /status。每层仅含字母、数字、点、横线或下划线。')
    throw Error('预期状态值须以字母或数字开头，可含点、冒号、横线或下划线，最多 64 位。')
  }
  return parsed.data
}
export function draft(template: Template, raw: Inputs, installed?: Installed): Draft {
  const values: Inputs = {}
  for (const f of template.fields) {
    if (!visibleField(f, { ...raw, ...values })) continue
    const value = (raw[f.id] ?? f.initial ?? '').trim().replace(/\r\n/g, '\n')
    if (!value && f.optional) continue
    if (!value || !valid(f, value) || (f.format === 'mountpoint' && value !== raw[f.id])) {
      if (f.format === 'mountpoint')
        throw Error('请核对「挂载点」。填写 / 或单个绝对路径，不能包含通配符、空格或相对路径段。')
      if (f.format === 'percent') throw Error('请核对「' + f.title + '」。填写 1 至 100 的整数。')
      throw Error('请核对「' + f.title + '」' + (f.hint ? '。' + f.hint : '。'))
    }
    values[f.id] = value
  }
  if (
    values.feedback === 'yes' &&
    values.replyTo &&
    !items(values.replyTo).every((item) => items(values.conversations).includes(item))
  )
    throw Error('回告会话必须包含在收件白名单内。')
  if (
    template.kind === 'quality' &&
    values.requireMerge === 'yes' &&
    !mergeTarget.refine(validProject).safeParse({
      provider: values.forge,
      projectId: Number(values.repositoryId),
      projectUrl: values.repositoryUrl,
      branch: values.branch,
    }).success
  )
    throw Error('请核对代码平台、HTTPS 仓库地址、数字编号和目标分支。')
  if (
    template.kind === 'monitor' &&
    [values.failures, values.recoveries].some((v) => Number(v) < 1 || Number(v) > 10)
  )
    throw Error('巡检触发和恢复次数须为 1 至 10。')
  if (template.kind === 'prometheus') {
    windowFromPlan(values)
    // Preserve the shape of approved instant-query plans.
    if (!Object.hasOwn(raw, 'checkWindow')) delete values.checkWindow
  }
  if (template.kind === 'node') {
    capacityFromPlan(values)
    // An earlier reviewed memory-only plan has no scope checkbox.
    if (!Object.hasOwn(raw, 'checkMount')) delete values.checkMount
  }
  if (template.kind === 'http') {
    businessFromPlan(values)
    // Preserve the shape of older, reviewed connectivity-only plans.
    if (!Object.hasOwn(raw, 'assertion')) delete values.assertion
  }
  if (template.kind === 'kubeobject') {
    const origin = clusterOrigin.safeParse(values.url)
    if (!origin.success) throw Error('仅填 HTTPS 源站，可含端口，不带路径或查询参数。')
    values.url = origin.data
    if (!kubeNamespace.safeParse(values.namespace).success)
      throw Error('命名空间须使用小写字母、数字和连字符，最多 63 个字符。')
    if (values.objectKind === 'Job' && !jobWindow.safeParse(Number(values.maxAgeMinutes)).success)
      throw Error('1 至 10080 分钟。用于发布时，Job 须在本次下发后启动。')
    targetFromPlan(values)
  }
  if (template.kind === 'tls' || template.kind === 'dns') {
    values.host = domainName.parse(values.host)
    if (template.kind === 'tls') {
      if (!certificateDays.safeParse(Number(values.minDays)).success)
        throw Error('最低剩余天数须为 1 至 365 的整数。')
    } else {
      const answers = expectedAnswers(
        values.host,
        dnsRecord.parse(values.record),
        items(values.expected),
      )
      if (!answers) throw Error('请核对记录类型和预期记录值，勿填写重复项。')
      values.expected = answers.join('\n')
    }
  }
  if (values.robot && !/^[A-Za-z0-9_-]{1,128}$/.test(values.robot))
    throw Error('请核对机器人编码。')
  if (template.kind === 'kubernetes' && values.pinned === 'yes' && values.auth !== 'yes')
    throw Error('受管镜像必须设置只读令牌。')
  if (template.kind === 'promotion' && items(values.path).length < 2)
    throw Error('环境晋级至少需要两个环境。')
  if (
    template.kind === 'runner' &&
    values.dailyStarts &&
    (+values.dailyStarts < 1 || +values.dailyStarts > 100000)
  )
    throw Error('每日启动上限应在 1 至 100000 之间。')
  if (
    template.kind === 'runner' &&
    values.monthlyStarts &&
    (+values.monthlyStarts < 1 || +values.monthlyStarts > 3100000)
  )
    throw Error('每月启动上限应在 1 至 3100000 之间。')
  if (template.kind === 'dependency') {
    const deps = items(values.dependsOn)
    if (deps.length > 50) throw Error('每项资源最多配置 50 个直接依赖。')
    if (deps.includes(values.id!)) throw Error('使用方不能依赖自身。')
  }
  if (template.kind === 'github') githubReplies(values)
  if (template.kind === 'gitlab') gitlabReplies(values)
  if (template.kind === 'wecom') wecomFields(values)
  if (template.kind === 'feishu') feishuReplies(values)
  if (template.kind === 'jira') {
    const target = jiraTarget.safeParse(values)
    if (!target.success) throw Error(target.error.issues[0]!.message)
  }
  const key = keyFor(template, values)
  if (installed && (installed.key !== key || installed.kind !== template.kind))
    throw Error('替换时不能修改编号或类型。')
  return { kind: template.kind, key, action: installed ? 'replace' : 'add', values }
}
export function normalizePlan(data: unknown): ConnectionPlan {
  const parsed = connectionPlan.safeParse(data)
  if (!parsed.success) throw Error('方案格式不匹配，请选择有效的接入方案。')
  const plan = parsed.data
  if (new TextEncoder().encode(JSON.stringify(plan)).length > 262144)
    throw Error('方案超过 256 KiB，请拆分变更。')
  const keys = new Set<string>()
  plan.changes = plan.changes.map((row) => {
    const template = templateFor(row.kind)!
    if (keys.has(row.key)) throw Error('同一接入项只能变更一次。')
    keys.add(row.key)
    if (plan.revision === 'new' && row.kind === 'security')
      throw Error('请在新实例向导中设置评审规则。')
    if (plan.revision === 'new' && row.action !== 'add') throw Error('新装方案只能新增接入项。')
    if (row.action === 'remove') {
      if (
        row.kind === 'security' ||
        row.key !== keyFor(template, { id: row.key.split('/')[1] ?? '' }) ||
        Object.keys(row.values).length
      )
        throw Error('无效的移除操作。')
      return row
    }
    const fresh = draft(
      template,
      row.values,
      row.action === 'replace' ? { key: row.key, kind: row.kind, label: '' } : undefined,
    )
    if (
      row.key !== fresh.key ||
      Object.keys(row.values).some((k) => !Object.hasOwn(fresh.values, k))
    )
      throw Error('存在未知字段、隐藏字段或编号冲突。')
    return fresh
  })
  return plan
}
export function makePlan(source: ConnectionInventory, changes: Draft[]): ConnectionPlan {
  return normalizePlan({
    format: 'io.vibeone.connections.v1',
    project: source.project,
    revision: source.revision,
    changes,
  })
}
export function restorePlan(source: ConnectionInventory, text: string) {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw Error('无法解析方案文件。')
  }
  const plan = normalizePlan(data)
  if (plan.project !== source.project) throw Error('方案属于其他项目。')
  if (plan.revision !== 'new' && plan.revision !== source.revision)
    throw Error('接入配置已变更，请根据当前配置重新核对。')
  for (const row of plan.changes) {
    const installed = source.installed.find((item) => item.key === row.key)
    if (row.action === 'add' ? !!installed : installed?.kind !== row.kind)
      throw Error('方案与已接入项冲突。')
    requireWindowChoice(row, installed)
  }
  return plan.changes
}
