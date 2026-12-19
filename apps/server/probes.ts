import {
  deploymentObject,
  isComplete,
  selectedContainer,
} from '../../packages/contracts/kubernetes.ts'
import { matchesRuntime } from '../../packages/plugin-sdk/src/runtime.ts'
import {
  gatewayLimits,
  isGateway,
  runtimeProbeMs,
  runtimeReadMs,
  runtimeReading,
  type RuntimeReading,
} from '../../packages/contracts/runtime.ts'
import { pinnedDigest, artifactDigest } from '../../packages/contracts/images.ts'
import { Client } from 'pg'
import { z } from 'zod'
import type { Probe } from '../../packages/contracts/model.ts'
import { type Config, type ResourceConfig, authorize, digest } from './config.ts'
import { actor, type Context, requireNotWithdrawn } from './context.ts'
import { requireThat } from './errors.ts'
import { observing, exclusive } from './environments.ts'
import { inspectBusiness } from './business-checks.ts'
import { readObject } from './kube-client.ts'
import { inspectCertificate, inspectRecords } from './domain-checks.ts'
import { limitedText } from './http.ts'

type Sample = Pick<
  Probe,
  'status' | 'summary' | 'image' | 'runtime' | 'domain' | 'kubeObject' | 'business'
>
const measured = (ok: boolean, summary: string): Sample => ({
  status: ok ? 'healthy' : 'unhealthy',
  summary,
})
const unknown = (summary: string): Sample => ({ status: 'unknown', summary })
const clusterHealth = z.object({
  status: z.enum(['green', 'yellow', 'red']),
  timed_out: z.boolean(),
  number_of_nodes: z.int().min(1),
})
const traces = z.object({
  traces: z
    .array(
      z.object({
        traceID: z
          .string()
          .regex(/^(?:[0-9a-f]{16}|[0-9a-f]{32})$/i)
          .refine((id) => !/^[0]+$/.test(id)),
      }),
    )
    .max(100),
  metrics: z.object({
    completedJobs: z.int().nonnegative().optional(),
    totalJobs: z.int().nonnegative().optional(),
    failedJobs: z.literal(0).optional(),
    skippedBlocks: z.literal(0).optional(),
  }),
  partial: z.literal(false).optional(),
  warnings: z.array(z.never()).optional(),
  error: z.never().optional(),
})
function traceSummary(r: Extract<ResourceConfig, { type: 'tempo' }>, json: unknown) {
  const data = traces.parse(json)
  const { totalJobs, completedJobs } = data.metrics
  const count = new Set(data.traces.map((t) => t.traceID.toLowerCase())).size
  const over = count > r.maxTraces
  if (!over && (!totalJobs || completedJobs !== totalJobs || data.traces.length > r.maxTraces))
    return unknown('链路搜索未完整返回')
  return measured(
    !over,
    r.windowMinutes +
      ' min · ' +
      (over ? '至少 ' : '匹配 ') +
      count +
      ' 条链路 · 阈值 ≤ ' +
      r.maxTraces,
  )
}
const sample = z.tuple([z.number(), z.string().trim().min(1)])
const prometheus = z.object({
  status: z.literal('success'),
  data: z.discriminatedUnion('resultType', [
    z.object({ resultType: z.literal('vector'), result: z.array(z.object({ value: sample })) }),
    z.object({ resultType: z.literal('scalar'), result: sample }),
  ]),
})
const loki = z.object({
  status: z.literal('success'),
  data: z.object({
    resultType: z.literal('streams'),
    result: z.array(z.object({ values: z.array(z.array(z.unknown()).min(2)) })),
  }),
})
function path(url: string, subpath: string, params: Record<string, string> = {}) {
  const target = new URL(url)
  target.pathname = target.pathname.replace(/\/$/, '') + subpath
  for (const [name, value] of Object.entries(params)) target.searchParams.set(name, value)
  return target
}
export function resourceRevision(resource: ResourceConfig) {
  return digest(JSON.stringify(resource))
}
function nodeSummary(body: string): Sample {
  const value = (metric: string) =>
    Number(body.match(new RegExp('^' + metric + '(?:\\{[^}]*\\})?\\s+(\\S+)', 'm'))?.[1])
  const total = value('node_memory_MemTotal_bytes'),
    available = value('node_memory_MemAvailable_bytes')
  if (
    !Number.isFinite(total) ||
    total <= 0 ||
    !Number.isFinite(available) ||
    available < 0 ||
    available > total
  )
    return unknown('缺少主机内存指标')
  const percent = (100 * available) / total
  return measured(percent >= 5, '可用内存 ' + percent.toFixed(1) + '% · 阈值 ≥ 5%')
}
async function checkPostgres(r: Extract<ResourceConfig, { type: 'postgres' }>, config: Config) {
  const client = new Client({
    host: r.host,
    user: r.user,
    password: config.secret(r.password),
    port: r.port,
    database: r.database,
    ssl: { rejectUnauthorized: true },
    connectionTimeoutMillis: 5000,
    statement_timeout: 4000,
    query_timeout: 5000,
    application_name: 'vibeone-probe',
    options: '-c default_transaction_read_only=on',
  })
  client.on('error', () => {})
  try {
    await client.connect()
    const result = await client.query<{ health: number }>('SELECT 1 AS health')
    return measured(result.rows[0]?.health === 1, 'PostgreSQL · SELECT 1')
  } finally {
    await client.end()
  }
}
async function sampleRuntime(
  config: Config,
  r: Extract<ResourceConfig, { type: 'runtime' }>,
  expected?: string,
  candidate?: string,
): Promise<Sample> {
  const url = new URL(r.url)
  if (candidate) url.searchParams.set('candidate', candidate)
  const gateway = isGateway(r.target.kind)
  const deadline = AbortSignal.timeout(
    gateway && candidate ? gatewayLimits.workspacePreviewMs : runtimeReadMs,
  )
  const timeout = () =>
    unknown(
      '网关核验超时。请核查上游能否在 ' +
        runtimeProbeMs / 1000 +
        ' 秒内响应，以及代理等待时长，再重试。',
    )
  let data: RuntimeReading
  try {
    const response = await fetch(url, {
      headers: { authorization: 'Bearer ' + config.secret(r.bearer), 'cache-control': 'no-cache' },
      redirect: 'error',
      signal: deadline,
    })
    if (!response.ok) {
      await response.body?.cancel()
      if (gateway && response.status === 504) return timeout()
      return unknown(
        candidate
          ? '预检未通过，请核对运行版本、健康状态和制品是否已入库'
          : '无法读取部署目标，请核对连接和只读凭据',
      )
    }
    data = runtimeReading.parse(JSON.parse(await limitedText(response, 16384)))
    deadline.throwIfAborted()
  } catch (error) {
    if (gateway && deadline.aborted) return timeout()
    throw error
  }
  if (!matchesRuntime(data.target, r.target) || data.candidate?.digest !== candidate)
    return unknown('部署目标、策略指纹或候选制品已变化')
  const mismatch = !!expected && data.current.digest !== expected
  const runtime = {
    profile: data.target.profile,
    current: data.current,
    ...(data.candidate ? { candidate: data.candidate } : {}),
  }
  const summary =
    r.target.name +
    ' · ' +
    (mismatch
      ? '运行版本与审批不符'
      : !data.healthy
        ? '运行健康检查未通过'
        : candidate
          ? '已核验回退版本'
          : expected
            ? '运行版本已匹配'
            : '当前版本') +
    ' ' +
    data.current.digest.slice(0, 19) +
    '…'
  return { ...measured(data.healthy && !mismatch, summary), runtime }
}
async function sampleResource(
  config: Config,
  r: ResourceConfig,
  expected?: string,
  candidate?: string,
): Promise<Sample> {
  if (r.type === 'runtime') return sampleRuntime(config, r, expected, candidate)
  if (r.type === 'http' && r.acceptance)
    return inspectBusiness(r.url, r.acceptance, r.bearer ? config.secret(r.bearer) : undefined)
  if (r.type === 'kubeobject') return readObject(r.url, r.target, config.secret(r.bearer))
  if (r.type === 'tls') return inspectCertificate(r)
  if (r.type === 'dns') return inspectRecords(r)
  if (r.type === 'postgres') return checkPostgres(r, config)
  if (r.type === 'mysql' || r.type === 'redis') {
    const { checkDatabase } = await import('./database-checks.ts')
    return measured(
      await checkDatabase(r, config.secret(r.password)),
      r.type === 'mysql' ? 'MySQL · SELECT 1' : 'Redis · PING',
    )
  }
  const time = Date.now()
  let url = new URL(r.url)
  if (r.type === 'kubernetes')
    url = path(r.url, '/apis/apps/v1/namespaces/' + r.namespace + '/deployments/' + r.deployment)
  if (r.type === 'search') url = path(r.url, '/_cluster/health', { timeout: '5s' })
  if (r.type === 'tempo') {
    const end = Math.floor(time / 1000)
    url = path(r.url, '/api/search', {
      q: r.query,
      limit: String(r.maxTraces + 1),
      start: String(end - r.windowMinutes * 60),
      end: String(end),
      spss: '1',
    })
  }
  if (r.type === 'prometheus') url = path(r.url, '/api/v1/query', { query: r.query, timeout: '5s' })
  if (r.type === 'loki')
    url = path(r.url, '/loki/api/v1/query_range', {
      query: r.query,
      limit: String(r.maxLines + 1),
      start: String(time - r.windowMinutes * 60000) + '000000',
      end: String(time) + '000000',
    })
  const response = await fetch(url, {
    headers: {
      ...(r.bearer
        ? {
            authorization:
              (r.type === 'search' ? r.scheme : 'Bearer') + ' ' + config.secret(r.bearer),
          }
        : {}),
      ...(r.type === 'tempo' && r.tenant ? { 'x-scope-orgid': r.tenant } : {}),
      ...(r.type === 'search' || r.type === 'tempo'
        ? { 'cache-control': 'no-cache', accept: 'application/json' }
        : {}),
    },
    redirect: 'error',
    signal: AbortSignal.timeout(7000),
  })
  if ((r.type === 'search' || r.type === 'tempo') && response.status !== 200) {
    await response.body?.cancel()
    return unknown('服务未返回完整结果 · HTTP ' + response.status)
  }
  if (!response.ok || r.type === 'http') {
    await response.body?.cancel()
    return measured(response.ok, 'HTTP ' + response.status)
  }
  const body = await limitedText(response, 4 * 1024 * 1024)
  if (r.type === 'node') return nodeSummary(body)
  const json: unknown = JSON.parse(body)
  if (r.type === 'tempo') return traceSummary(r, json)
  if (r.type === 'search') {
    const data = clusterHealth.parse(json)
    if (data.timed_out) return unknown('读取集群状态超时')
    const colors = { green: '绿色', yellow: '黄色', red: '红色' }
    return measured(
      data.status === 'green' || (r.minimum === 'yellow' && data.status === 'yellow'),
      '集群' +
        colors[data.status] +
        ' · ' +
        data.number_of_nodes +
        ' 个节点 · 最低要求' +
        colors[r.minimum],
    )
  }
  if (r.type === 'kubernetes') {
    const data = deploymentObject.parse(json)
    const { metadata, spec, status } = data
    if (
      metadata.name !== r.deployment ||
      metadata.namespace !== r.namespace ||
      metadata.deletionTimestamp
    )
      return unknown('目标不匹配或已删除')
    if (spec.paused) return measured(false, '工作负载已暂停')
    const replicas =
      'Ready ' +
      status.readyReplicas +
      '/' +
      spec.replicas +
      ' · Updated ' +
      status.updatedReplicas +
      ' · Available ' +
      status.availableReplicas
    if (!r.image) return measured(isComplete(data), replicas)
    if (metadata.uid !== r.image.uid) return unknown('工作负载 UID 已变化，请核对目标')
    const container = selectedContainer(data, r.image.container)
    const digest = container && pinnedDigest(container.image, r.image.repository)
    if (!digest) return measured(false, replicas + ' · 容器、仓库或镜像摘要不匹配')
    const image = { uid: metadata.uid, generation: metadata.generation, digest }
    if (expected !== undefined && digest !== expected)
      return { ...measured(false, replicas + ' · 镜像与已批准版本不符'), image }
    return {
      ...measured(
        isComplete(data),
        replicas + ' · ' + (expected ? '镜像已匹配 ' : '当前镜像 ') + digest.slice(0, 19) + '…',
      ),
      image,
    }
  }
  if (r.type === 'prometheus') {
    const { data } = prometheus.parse(json)
    const samples =
      data.resultType === 'scalar' ? [data.result] : data.result.map((item) => item.value)
    if (
      !samples.length ||
      samples.some(
        ([ts, val]) => Math.abs(ts * 1000 - time) > 300_000 || !Number.isFinite(Number(val)),
      )
    )
      return unknown('缺少有效的近期样本')
    const values = samples.map(([, val]) => Number(val))
    const min = r.operator === 'gte'
    const extreme = values.reduce((a, b) => (min ? Math.min(a, b) : Math.max(a, b)))
    return measured(
      min ? extreme >= r.threshold : extreme <= r.threshold,
      (min ? 'min ' : 'max ') + extreme + ' · ' + (min ? '≥ ' : '≤ ') + r.threshold,
    )
  }
  const { data } = loki.parse(json)
  const count = data.result.reduce((total, stream) => total + stream.values.length, 0)
  return measured(
    count <= r.maxLines,
    r.windowMinutes +
      ' min · 匹配 ' +
      count +
      (count > r.maxLines ? '+' : '') +
      ' 条 · 阈值 ≤ ' +
      r.maxLines,
  )
}
export async function measure(
  config: Config,
  resource: ResourceConfig,
  expected?: string,
  candidate?: string,
): Promise<Sample> {
  try {
    return await sampleResource(config, resource, expected, candidate)
  } catch {
    return unknown('连接失败、超时或返回格式不匹配')
  }
}
export class Probes {
  private live = new Set<string>()
  async scheduled(config: Config, project: string, resource: ResourceConfig) {
    const key = project + '/' + resource.id
    if (this.live.has(key)) return
    this.live.add(key)
    const started = performance.now()
    try {
      const { status, summary } = await measure(config, resource)
      return { status, summary, latencyMs: Math.round(performance.now() - started) }
    } finally {
      this.live.delete(key)
    }
  }
  async run(ctx: Context, config: Config, id: string, preview?: Probe['preview']) {
    authorize(ctx.member, 'operator', 'reviewer', 'developer')
    const { project, member, store } = ctx
    const resource = project.resources.find((r) => r.id === id)
    requireThat(resource, '资源尚未配置', 404)
    let candidate: string | undefined
    if (preview) {
      authorize(member, 'operator', 'developer')
      requireThat(resource.type === 'runtime', '此资源不是部署目标')
      const requirement = store.get(project.id, 'requirement', preview.id, preview.version)
      requireNotWithdrawn(requirement)
      requireThat(requirement.stage === 'release' && requirement.build, '请先通过构建和验收', 409)
      exclusive(store, project.id, resource.environment, preview.id)
      candidate = artifactDigest(requirement.build.artifact, resource.target.package)
      requireThat(candidate, '构建制品与部署目标不匹配')
    }
    const key = project.id + '/' + id
    requireThat(!this.live.has(key), '资源正在检查，请稍后再试', 409)
    this.live.add(key)
    try {
      const observed = preview ? undefined : observing(store, project.id, resource.environment, id)
      const link = observed?.link
      const expected =
        observed &&
        ((resource.type === 'kubernetes' && resource.image) || resource.type === 'runtime')
          ? (artifactDigest(observed.artifact, project.quality!.package) ?? 'invalid')
          : undefined
      const started = performance.now(),
        startedAt = store.now()
      const result = await measure(config, resource, expected, candidate)
      const latencyMs = Math.round(performance.now() - started)
      return store.atomic(() => {
        if (preview) {
          store.get(project.id, 'requirement', preview.id, preview.version)
          exclusive(store, project.id, resource.environment, preview.id)
        }
        const probe = store.insert(project.id, 'probe', {
          ...(preview ? { preview } : {}),
          resource: id,
          ...link,
          ...result,
          checkedBy: actor(member),
          startedAt,
          latencyMs,
          resourceRevision: resourceRevision(resource),
        })
        store.event(project.id, member, {
          type: 'probe.' + probe.status,
          subject: id,
          requirement: link?.requirement ?? preview?.id,
          note: probe.summary,
        })
        return probe
      })
    } finally {
      this.live.delete(key)
    }
  }
}
