import { endpoint } from './config.ts'
import { limitedText } from './http.ts'
import {
  prometheusBase,
  rangeSelector,
  type PrometheusWindow,
  type MetricLimit,
} from '../../packages/contracts/prometheus.ts'
import { assessPrometheus, type PrometheusReading } from './prometheus-data.ts'

type Target = MetricLimit & { url: string; query?: string; window?: PrometheusWindow }
const unknown = (message: string): PrometheusReading => ({
  status: 'unknown',
  summary: 'Prometheus · ' + message,
})
function current(headers: Headers, now: number, continuous: boolean) {
  const date = headers.get('date')
  if (headers.has('warning') || (headers.has('age') && headers.get('age') !== '0')) return false
  if (!date) return !continuous
  return (
    new Date(date).toUTCString() === date &&
    Math.abs(Date.parse(date) - now) <= (continuous ? 30_000 : 300_000)
  )
}

export async function inspectPrometheus(
  target: Target,
  bearer?: string,
): Promise<PrometheusReading> {
  const { url, window, query } = target
  if (
    !endpoint.safeParse(url).success ||
    (window ? query !== undefined || !prometheusBase(url) : !query?.trim() || query.length > 1200)
  )
    return unknown('检查地址或规则无效')
  if (url.startsWith('https:') && process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0')
    return unknown('请启用 TLS 证书验证')
  if (bearer !== undefined && !/^[A-Za-z0-9._~+/-]{1,16384}={0,2}$/.test(bearer))
    return unknown('请核对访问令牌')
  const signal = AbortSignal.timeout(7000)
  try {
    const service = new URL(url)
    service.pathname = service.pathname.replace(/\/$/, '') + '/api/v1/query'
    const end = Math.floor(Date.now() / 1000) * 1000
    const params = new URLSearchParams({
      query: window ? rangeSelector(window) : query!,
      ...(window ? { time: String(end / 1000) } : {}),
      timeout: '5s',
    })
    // Preserve the existing GET for instant PromQL. Keep new range selectors out of URLs.
    if (!window) for (const [name, value] of params) service.searchParams.set(name, value)
    const response = await fetch(service, {
      method: window ? 'POST' : 'GET',
      ...(window ? { body: params } : {}),
      headers: {
        accept: 'application/json',
        'cache-control': 'no-store',
        ...(bearer ? { authorization: 'Bearer ' + bearer } : {}),
      },
      cache: 'no-store',
      redirect: 'error',
      signal,
    })
    if (response.status !== 200 || response.redirected || response.headers.has('content-range')) {
      await response.body?.cancel()
      if (response.status === 401 || response.status === 403) return unknown('请核对访问权限')
      return unknown('未收到完整响应 · HTTP ' + response.status)
    }
    const media = response.headers.get('content-type')
    if (
      (window || media) &&
      (!media || !/^application\/json(?:\s*;\s*charset=(?:utf-8|"utf-8"))?$/i.test(media))
    ) {
      await response.body?.cancel()
      return unknown('请核对 JSON 响应类型和 UTF-8 编码')
    }
    const text = await limitedText(response, 4 * 1024 * 1024)
    const now = Date.now()
    if (!current(response.headers, now, Boolean(window)))
      return unknown('无法确认响应完整性和新鲜度，请核对时钟和缓存。')
    return assessPrometheus(text, target, now, window ? { policy: window, end } : undefined)
  } catch {
    return signal.aborted
      ? unknown('读取指标超时')
      : unknown('无法读取完整指标，请核对服务、规则和响应大小。')
  }
}
