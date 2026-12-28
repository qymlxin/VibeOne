import {
  clusterOrigin,
  objectTarget,
  objectRoute,
  type ObjectTarget,
} from '../../packages/contracts/kube-objects.ts'
import { limitedText } from '../../packages/contracts/http.ts'
import { assessObject, uncertain, type ObjectReading } from './kube-checks.ts'

function isFresh(headers: Headers) {
  const date = headers.get('date')
  if (!date || new Date(date).toUTCString() !== date) return false
  const age = headers.get('age')
  return (!headers.has('age') || age === '0') && Math.abs(Date.parse(date) - Date.now()) <= 300000
}

export async function readObject(
  url: string,
  binding: ObjectTarget,
  bearer: string,
): Promise<ObjectReading> {
  const origin = clusterOrigin.safeParse(url)
  const target = objectTarget.safeParse(binding)
  if (!origin.success || !target.success)
    return { status: 'unknown', summary: 'Kubernetes · 集群源站或对象绑定无效' }
  const { kind } = target.data
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0')
    return uncertain(kind, '请启用 TLS 证书验证')
  if (typeof bearer !== 'string' || !/^[A-Za-z0-9._~+/-]{1,16384}={0,2}$/.test(bearer))
    return uncertain(kind, '请核对只读令牌')
  try {
    const response = await fetch(origin.data + objectRoute(target.data).path, {
      method: 'GET',
      headers: {
        authorization: 'Bearer ' + bearer,
        accept: 'application/json',
        'cache-control': 'no-store',
      },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(7000),
    })
    if (response.status !== 200 || response.redirected || response.headers.has('content-range')) {
      await response.body?.cancel()
      if (response.status === 401 || response.status === 403)
        return uncertain(kind, '请核对令牌和该对象的 get 权限')
      if (response.status === 404) return uncertain(kind, '未找到已绑定的对象')
      return uncertain(kind, '集群 API 未返回完整结果')
    }
    if (!isFresh(response.headers)) {
      await response.body?.cancel()
      return uncertain(kind, '响应时间无法核实，请检查时钟和缓存')
    }
    if (
      response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !==
      'application/json'
    ) {
      await response.body?.cancel()
      return uncertain(kind, '集群 API 未返回 JSON')
    }
    const raw = await limitedText(response, 2 * 1024 * 1024)
    return assessObject(target.data, JSON.parse(raw))
  } catch {
    return uncertain(kind, '未能在时限内读取有效结果，请核对连通性、证书和响应')
  }
}
