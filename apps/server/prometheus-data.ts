import { assertUniqueJsonKeys } from './http.ts'
import type { Probe } from '../../packages/contracts/model.ts'
import {
  type MetricLimit,
  type PrometheusWindow,
  type PrometheusProof,
  passesThreshold,
  prometheusWindow,
  pointsPerSeries,
  sampleBudget,
} from '../../packages/contracts/prometheus.ts'

export type PrometheusReading = Pick<Probe, 'status' | 'summary'> & { prometheus?: PrometheusProof }
type ObjectRow = Record<string, unknown>
const invalid = '指标响应格式或数值无效'
const partial = '返回警告或结果不完整，请核对指标服务。'
class ReadingError extends Error {}
function fail(reason = invalid): never {
  throw new ReadingError(reason)
}
function object(value: unknown, keys?: readonly string[]): ObjectRow {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail()
  if (keys && Object.keys(value).some((key) => !keys.includes(key))) fail()
  return value as ObjectRow
}
function metadata(row: ObjectRow) {
  for (const key of ['warnings', 'infos']) {
    const value = row[key]
    if (value !== undefined && (!Array.isArray(value) || value.length)) fail(partial)
  }
  for (const key of ['partial', 'isPartial', 'partialResponse'])
    if (row[key] !== undefined && row[key] !== false) fail(partial)
}
function response(body: string) {
  if (body.includes('\ufffd')) fail()
  assertUniqueJsonKeys(body)
  const options = ['warnings', 'infos', 'stats', 'partial', 'isPartial', 'partialResponse']
  const result = object(JSON.parse(body), ['status', 'data', ...options])
  if (result.status !== 'success') fail(partial)
  metadata(result)
  const data = object(result.data, ['resultType', 'result', ...options])
  metadata(data)
  return data
}
function point(raw: unknown) {
  if (!Array.isArray(raw) || raw.length !== 2) fail()
  const [at, text] = raw
  if (
    typeof at !== 'number' ||
    !Number.isFinite(at) ||
    at <= 0 ||
    typeof text !== 'string' ||
    text.length > 64 ||
    !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d{1,3})?$/.test(text)
  )
    fail()
  const ms = Math.round(at * 1000)
  const value = Number(text)
  if (
    !Number.isSafeInteger(ms) ||
    Math.abs(ms - at * 1000) > 0.001 ||
    !Number.isFinite(value) ||
    (value === 0 && /[1-9]/.test(text.split(/[eE]/, 1)[0]!))
  )
    fail()
  return { value, ms }
}
function identity(raw: unknown, seen: Set<string>, policy?: PrometheusWindow) {
  const labels = object(raw)
  const keys = Object.keys(labels)
  if (
    keys.length > 64 ||
    keys.some((key) => {
      const value = labels[key]
      return !key || key.length > 256 || typeof value !== 'string' || value.length > 1024
    })
  )
    fail()
  if (
    policy &&
    (labels.__name__ !== policy.metric ||
      policy.labels.some(
        ({ name, value }) => !Object.hasOwn(labels, name) || labels[name] !== value,
      ))
  )
    fail('返回的指标或标签与配置不一致')
  const fingerprint = JSON.stringify(keys.sort().map((k) => [k, labels[k]]))
  if (seen.has(fingerprint)) fail('返回重复序列，无法确认覆盖范围。')
  seen.add(fingerprint)
}
function compare(limit: MetricLimit, worst: number) {
  const passed = passesThreshold(limit, worst)
  const op = limit.operator === 'gte' ? (passed ? '≥' : '<') : passed ? '≤' : '>'
  return (
    (limit.operator === 'gte' ? '最低值 ' : '最高值 ') +
    worst +
    '\u00a0' +
    op +
    '\u00a0' +
    limit.threshold
  )
}
function instant(data: ObjectRow, limit: MetricLimit, now: number): PrometheusReading {
  const records =
    data.resultType === 'scalar'
      ? [{ value: data.result }]
      : data.resultType === 'vector'
        ? data.result
        : undefined
  if (!Array.isArray(records) || !records.length || records.length > sampleBudget)
    fail('缺少有效的近期样本')
  const seen = new Set<string>()
  const low = limit.operator === 'gte'
  let worst = low ? Infinity : -Infinity
  for (const raw of records) {
    const row = object(raw, ['value', 'metric'])
    if (row.metric !== undefined || records.length > 1) identity(row.metric, seen)
    const { ms, value } = point(row.value)
    if (Math.abs(now - ms) > 300_000) fail('缺少有效的近期样本')
    worst = low ? Math.min(worst, value) : Math.max(worst, value)
  }
  return {
    status: passesThreshold(limit, worst) ? 'healthy' : 'unhealthy',
    summary: compare(limit, worst),
  }
}

function continuous(
  data: ObjectRow,
  limit: MetricLimit,
  policy: PrometheusWindow,
  end: number,
  now: number,
): PrometheusReading {
  const rows = data.result
  const { seconds, maxGapSeconds, expectedSeries } = policy
  if (!Number.isSafeInteger(end) || end % 1000 || end > now || !Number.isFinite(now))
    fail('观察时间无效')
  if (data.resultType !== 'matrix' || !Array.isArray(rows)) fail('未收到连续窗口的原始样本')
  if (rows.length !== expectedSeries)
    fail('序列数量不符，请核对预期的 ' + expectedSeries + ' 条序列。')
  const start = end - seconds * 1000
  const seen = new Set<string>()
  const low = limit.operator === 'gte'
  let worst = low ? Infinity : -Infinity
  let samples = 0,
    largestGapMs = 0
  const checkGap = (ms: number) => {
    if (ms > maxGapSeconds * 1000)
      fail('采样间隔超过 ' + maxGapSeconds + ' 秒，请核查抓取或记录规则。')
    largestGapMs = Math.max(largestGapMs, ms)
  }
  for (const raw of rows) {
    const row = object(raw, ['metric', 'values'])
    identity(row.metric, seen, policy)
    if (!Array.isArray(row.values) || row.values.length < pointsPerSeries(policy))
      fail('采样点不足，请核查窗口和抓取周期。')
    samples += row.values.length
    if (samples > sampleBudget) fail('样本超过 16,384 个，请缩短观察窗口或减少序列。')
    let last = start
    let first = true
    for (const sample of row.values) {
      const { ms, value } = point(sample)
      if (ms < last || ms > end || (!first && ms === last)) fail('样本超出窗口、重复或顺序错误')
      checkGap(ms - last)
      first = false
      last = ms
      worst = low ? Math.min(worst, value) : Math.max(worst, value)
    }
    checkGap(end - last)
    if (now - last > maxGapSeconds * 1000) fail('最新样本已过期，请核对时钟和抓取状态。')
  }
  const summary =
    '连续 ' +
    seconds +
    ' 秒 · ' +
    expectedSeries +
    ' 条序列 · ' +
    samples +
    ' 个样本 · ' +
    compare(limit, worst)
  if (!passesThreshold(limit, worst)) return { status: 'unhealthy', summary }
  return {
    status: 'healthy',
    summary,
    prometheus: {
      seconds,
      maxGapSeconds,
      expectedSeries,
      samples,
      largestGapMs,
      worst,
      operator: limit.operator,
      threshold: limit.threshold,
      endedAt: new Date(end).toISOString(),
    },
  }
}

export function assessPrometheus(
  body: string,
  limit: MetricLimit,
  now: number,
  window?: { policy: PrometheusWindow; end: number },
): PrometheusReading {
  try {
    if (
      !Number.isFinite(now) ||
      !Number.isFinite(limit.threshold) ||
      !['gte', 'lte'].includes(limit.operator)
    )
      fail()
    const data = response(body)
    return window
      ? continuous(data, limit, prometheusWindow.parse(window.policy), window.end, now)
      : instant(data, limit, now)
  } catch (error) {
    return { status: 'unknown', summary: error instanceof ReadingError ? error.message : invalid }
  }
}
