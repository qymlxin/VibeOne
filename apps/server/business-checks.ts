import {
  businessRule,
  businessUrl,
  type BusinessProof,
  type BusinessRule,
} from '../../packages/contracts/business.ts'
import { limitedText } from '../../packages/contracts/http.ts'

type Reading = {
  status: 'healthy' | 'unhealthy' | 'unknown'
  summary: string
  business?: BusinessProof
}
function unknown(reason: string): Reading {
  return { status: 'unknown', summary: '业务检查 · ' + reason }
}

// A successful JSON.parse alone hides repeated names and can round a decimal to an integer.
// Inspect structure first, then use the original numeric token supplied by Node 22.
function scalar(source: string, pointer: string): unknown {
  const stack: Set<string>[] = []
  for (let i = 0; i < source.length; i++) {
    const part = source[i]
    if (part === '{' || part === '[') {
      if (stack.length >= 32) throw Error('depth')
      stack.push(new Set())
    } else if (part === '}' || part === ']') stack.pop()
    else if (part === '"') {
      const start = i
      while (++i < source.length && source[i] !== '"') {
        if (source[i] === '\\') i++
      }
      if (i >= source.length) throw Error('quote')
      const end = i + 1
      while (i + 1 < source.length && /\s/.test(source[i + 1]!)) i++
      if (source[i + 1] !== ':') continue
      const names = stack.at(-1)
      const name = JSON.parse(source.slice(start, end)) as string
      if (!names || names.has(name)) throw Error('duplicate')
      names.add(name)
    }
  }
  let current: unknown = JSON.parse(
    source,
    (_key: string, value: unknown, context?: { source?: string }) =>
      typeof value === 'number' &&
      (!Number.isSafeInteger(value) || String(value) !== context?.source)
        ? null
        : value,
  )
  for (const key of pointer.slice(1).split('/')) {
    if (
      !current ||
      typeof current !== 'object' ||
      !Object.hasOwn(current, key) ||
      (Array.isArray(current) && !/^(?:0|[1-9]\d*)$/.test(key))
    )
      return undefined
    current = (current as Record<string, unknown>)[key]
  }
  return current
}

function validMedia(header: string | null, kind: BusinessRule['kind']) {
  const parts = header
    ?.toLowerCase()
    .split(';')
    .map((part) => part.trim())
  if (
    !parts ||
    parts.length > 2 ||
    (parts.length === 2 && !/^charset=(?:utf-8|"utf-8")$/.test(parts[1]!))
  )
    return false
  return kind === 'text'
    ? parts[0] === 'text/plain'
    : /^application\/(?:[a-z0-9_.+-]+\+)?json$/.test(parts[0]!)
}
function fresh(headers: Headers) {
  const date = headers.get('date')
  return Boolean(
    date &&
    new Date(date).toUTCString() === date &&
    Math.abs(Date.now() - Date.parse(date)) <= 300000 &&
    (!headers.has('age') || headers.get('age') === '0'),
  )
}

export async function inspectBusiness(
  url: string,
  acceptance: BusinessRule,
  bearer?: string,
): Promise<Reading> {
  const rule = businessRule.safeParse(acceptance)
  if (!rule.success || !businessUrl(url)) return unknown('检查地址或规则无效')
  if (url.startsWith('https:') && process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0')
    return unknown('请启用 TLS 证书验证')
  if (bearer !== undefined && !/^[A-Za-z0-9._~+/-]{1,16384}={0,2}$/.test(bearer))
    return unknown('请核对访问令牌')
  const { kind, expected } = rule.data
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        accept: kind === 'text' ? 'text/plain' : 'application/json, */*;q=0.1',
        'cache-control': 'no-store',
        ...(bearer ? { authorization: 'Bearer ' + bearer } : {}),
      },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(7000),
    })
    if (response.status !== 200 || response.redirected || response.headers.has('content-range')) {
      await response.body?.cancel()
      if (response.status === 401 || response.status === 403) return unknown('请核对访问权限')
      if (response.status >= 400)
        return { status: 'unhealthy', summary: '业务检查 · HTTP ' + response.status }
      return unknown('未收到完整的 HTTP 200 响应')
    }
    if (!fresh(response.headers)) {
      await response.body?.cancel()
      return unknown('无法确认响应时间，请核对时钟和缓存')
    }
    if (!validMedia(response.headers.get('content-type'), kind)) {
      await response.body?.cancel()
      return unknown('请核对响应类型和 UTF-8 编码')
    }
    const raw = await limitedText(response, 65536)
    if (raw.includes('\ufffd')) return unknown('响应编码无效')
    let actual: unknown
    try {
      actual =
        rule.data.kind === 'text' ? raw.replace(/\r?\n$/, '') : scalar(raw, rule.data.pointer)
    } catch {
      return unknown('JSON 格式、字段唯一性或嵌套深度无效')
    }
    if (actual === undefined || actual === null || typeof actual === 'object')
      return unknown('未找到可验证的业务字段值')
    if (actual !== expected) return { status: 'unhealthy', summary: '业务检查 · 响应与预期不符' }
    return {
      status: 'healthy',
      summary: '业务检查 · ' + (kind === 'text' ? '纯文本' : 'JSON 字段') + '匹配',
      business: { kind, status: 200 },
    }
  } catch {
    return unknown('无法在时限内读取完整响应，请核对连通性、证书和响应大小')
  }
}
