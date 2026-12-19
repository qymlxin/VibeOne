import {
  deploymentObject,
  isComplete,
  selectedContainer,
} from '../../packages/contracts/kubernetes.ts'
import { pinnedDigest, artifactDigest } from '../../packages/contracts/images.ts'
import { Client } from 'pg'
import { z } from 'zod'
import type { Probe } from '../../packages/contracts/model.ts'
import { type Config, type ResourceConfig, authorize, digest } from './config.ts'
import { actor, type Context } from './context.ts'
import { requireThat } from './errors.ts'
import { observing } from './environments.ts'
import { limitedText } from './http.ts'

type Sample = Pick<Probe, 'status' | 'summary' | 'image'>
const measured = (ok: boolean, summary: string): Sample => ({
  status: ok ? 'healthy' : 'unhealthy',
  summary,
})
const unknown = (summary: string): Sample => ({ status: 'unknown', summary })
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
async function sampleResource(
  config: Config,
  r: ResourceConfig,
  expected?: string,
): Promise<Sample> {
  if (r.type === 'postgres') return checkPostgres(r, config)
  const time = Date.now()
  let url = new URL(r.url)
  if (r.type === 'kubernetes')
    url = path(r.url, '/apis/apps/v1/namespaces/' + r.namespace + '/deployments/' + r.deployment)
  if (r.type === 'prometheus') url = path(r.url, '/api/v1/query', { query: r.query, timeout: '5s' })
  if (r.type === 'loki')
    url = path(r.url, '/loki/api/v1/query_range', {
      query: r.query,
      limit: String(r.maxLines + 1),
      start: String(time - r.windowMinutes * 60000) + '000000',
      end: String(time) + '000000',
    })
  const response = await fetch(url, {
    headers: r.bearer ? { authorization: 'Bearer ' + config.secret(r.bearer) } : {},
    redirect: 'error',
    signal: AbortSignal.timeout(7000),
  })
  if (!response.ok || r.type === 'http') {
    await response.body?.cancel()
    return measured(response.ok, 'HTTP ' + response.status)
  }
  const body = await limitedText(response, 4 * 1024 * 1024)
  if (r.type === 'node') return nodeSummary(body)
  const json: unknown = JSON.parse(body)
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
): Promise<Sample> {
  try {
    return await sampleResource(config, resource, expected)
  } catch {
    return unknown('连接失败、超时或返回格式不匹配')
  }
}
export class Probes {
  private live = new Set<string>()
  async run(ctx: Context, config: Config, id: string) {
    authorize(ctx.member, 'operator', 'reviewer', 'developer')
    const { project, member, store } = ctx
    const resource = project.resources.find((r) => r.id === id)
    requireThat(resource, '资源尚未配置', 404)
    const key = project.id + '/' + id
    requireThat(!this.live.has(key), '资源正在检查，请稍后再试', 409)
    this.live.add(key)
    try {
      const observed = observing(store, project.id, resource.environment, id)
      const link = observed?.link
      const expected =
        observed && resource.type === 'kubernetes' && resource.image
          ? (artifactDigest(observed.artifact, project.quality!.package) ?? 'invalid')
          : undefined
      const started = performance.now(),
        startedAt = store.now()
      const result = await measure(config, resource, expected)
      const latencyMs = Math.round(performance.now() - started)
      return store.atomic(() => {
        const probe = store.insert(project.id, 'probe', {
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
          requirement: link?.requirement,
          note: probe.summary,
        })
        return probe
      })
    } finally {
      this.live.delete(key)
    }
  }
}
