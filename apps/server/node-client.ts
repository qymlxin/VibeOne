import {
  nodeCapacity,
  nodeCapacityUrl,
  type NodeCapacity,
} from '../../packages/contracts/node-capacity.ts'
import { limitedText } from './http.ts'
import { nodeMetrics, nodeFreshMs, type NodeReading } from './node-metrics.ts'

const unknown = (reason: string): NodeReading => ({
  status: 'unknown',
  summary: '主机容量 · ' + reason,
})

function textFormat(type: string | null) {
  if (!type || type.length > 256) return false
  const [media, ...options] = type
    .toLowerCase()
    .split(';')
    .map((x) => x.trim())
  if (media !== 'text/plain') return false
  const keys = new Set<string>()
  for (const option of options) {
    const [key] = option.split('=')
    if (
      !key ||
      keys.has(key) ||
      !/^(?:version=(?:0\.0\.4|"0\.0\.4")|charset=(?:utf-8|"utf-8")|escaping=(?:underscores|allow-utf-8))$/.test(
        option,
      )
    )
      return false
    keys.add(key)
  }
  return true
}

function recent(headers: Headers, now: number) {
  const date = headers.get('date')
  return (
    date &&
    new Date(date).toUTCString() === date &&
    Math.abs(now - Date.parse(date)) <= nodeFreshMs &&
    (!headers.has('age') || headers.get('age') === '0') &&
    !headers.has('warning')
  )
}

export async function inspectNodeCapacity(
  url: string,
  policy: NodeCapacity,
  bearer?: string,
): Promise<NodeReading> {
  const parsed = nodeCapacity.safeParse(policy)
  if (!parsed.success || !nodeCapacityUrl(url)) return unknown('检查地址或规则无效')
  if (url.startsWith('https:') && process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0')
    return unknown('请启用 TLS 证书验证')
  if (bearer !== undefined && !/^[A-Za-z0-9._~+/-]{1,16384}={0,2}$/.test(bearer))
    return unknown('请核对访问令牌')
  const signal = AbortSignal.timeout(7000)
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        accept: 'text/plain; version=0.0.4',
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
    if (!textFormat(response.headers.get('content-type'))) {
      await response.body?.cancel()
      return unknown('请核对 Prometheus 文本格式和 UTF-8 编码')
    }
    const body = await limitedText(response, 4 * 1024 * 1024)
    const now = Date.now()
    if (!recent(response.headers, now)) return unknown('无法确认指标新鲜度，请核对时钟和缓存。')
    if (body.includes('\ufffd')) return unknown('主机指标编码无效')
    return nodeMetrics(body, parsed.data, now)
  } catch {
    return signal.aborted
      ? unknown('读取指标超时')
      : unknown('无法读取完整指标，请核对连通性、证书和响应大小。')
  }
}
