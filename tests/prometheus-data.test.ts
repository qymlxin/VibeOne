import test from 'node:test'
import assert from 'node:assert/strict'
import { assessPrometheus } from '../apps/server/prometheus-data.ts'
import { matchesWindow, sampleBudget } from '../packages/contracts/prometheus.ts'
import {
  limit,
  windowPolicy as policy,
  endTime as end,
  healthyProof,
  matrix,
  privateProm,
} from './prometheus-fixture.ts'

const scan = (data: unknown, now = end, check = limit) => {
  const reading = assessPrometheus(
    typeof data === 'string' ? data : JSON.stringify(data),
    check,
    now,
    { policy, end },
  )
  assert.doesNotMatch(JSON.stringify(reading), privateProm)
  if (reading.status === 'healthy') assert.ok(matchesWindow(policy, check, reading.prometheus))
  else assert.equal(reading.prometheus, undefined)
  return reading
}
const times = (...offsets: number[]) =>
  offsets.map((n) => [(end + n) / 1000, '1'] as [number, string])
function withTimes(...offsets: number[]) {
  const data = matrix()
  data.data.result[1]!.values = times(...offsets)
  return data
}
test('raw Prometheus matrices evaluate every series, every point and either left boundary', () => {
  const data = matrix()
  const reading = scan(data)
  assert.equal(reading.status, 'healthy')
  assert.deepEqual(reading.prometheus, healthyProof)
  assert.equal(scan(withTimes(-60_000, -40_000, -20_000, 0)).status, 'healthy')
  assert.equal(scan(withTimes(-40_000, -20_000, 0)).status, 'healthy')
  assert.equal(scan(withTimes(-40_012, -35_002, -25_000, -13_234, -101)).status, 'healthy')
  assert.equal(scan(data, end, { operator: 'lte', threshold: 1 }).prometheus?.worst, 1)
  data.data.result[0]!.values[1]![1] = '0.0001'
  assert.equal(scan(data).status, 'unhealthy')
  assert.match(scan(data).summary, /0\.0001\s<\s0\.99/)
  data.data.result[1]!.values[2]![1] = '1.01e+0'
  assert.equal(scan(data, end, { operator: 'lte', threshold: 1 }).status, 'unhealthy')
})

test('a sparse or stale window cannot be rescued by a passing newest point or a dense neighboring series', () => {
  for (const offsets of [
    [],
    [-20_000, 0],
    [-39_999, -20_000, 0],
    [-42_000, -21_999, -2_000],
    [-60_000, -45_000, -20_001],
    [-60_001, -40_000, -20_000, 0],
    [-45_000, -30_000, -15000, 1],
    [-40_000, -20_000, -20_000, 0],
    [-60_000, -20000, -30000, 0],
  ]) {
    const data = withTimes(...offsets)
    assert.equal(scan(data).status, 'unknown')
  }
  const stalled = withTimes(-60_000, -40_000, -20_000)
  assert.equal(scan(stalled, end).status, 'healthy')
  assert.equal(scan(stalled, end + 1).status, 'unknown')
  assert.equal(scan(matrix(), end - 1).status, 'unknown')
  const excess = matrix()
  excess.data.result[0]!.values = Array.from({ length: sampleBudget + 1 }, () => [end / 1000, '1'])
  assert.equal(scan(excess).status, 'unknown')
  assert.match(scan(excess).summary, /16,384/)
})

test('series count and label identity are exact and duplicates cannot inflate coverage', () => {
  for (const mismatch of [
    'missing',
    'extra',
    'duplicate',
    'metric',
    'label',
    'absent',
    'shape',
    'mixed',
  ]) {
    const data = matrix()
    const rows = data.data.result
    const other = rows[1]!
    if (mismatch === 'missing') rows.pop()
    if (mismatch === 'extra') rows.push(rows[0]!)
    if (mismatch === 'duplicate')
      Object.assign(other, {
        metric: Object.fromEntries(Object.entries(rows[0]!.metric).reverse()),
      })
    if (mismatch === 'metric') other.metric.__name__ = 'other'
    if (mismatch === 'label') other.metric.region = 'other'
    if (mismatch === 'absent') Reflect.deleteProperty(other.metric, 'job')
    if (mismatch === 'shape') Object.assign(other.metric, { instance: {} })
    if (mismatch === 'mixed') Object.assign(other, { histograms: [] })
    assert.equal(scan(data).status, 'unknown', mismatch)
  }
})

test('warning text, partial flags, duplicate JSON keys and unsupported values remain private', () => {
  const data = matrix()
  for (const bad of [
    { warnings: ['private-error'] },
    { infos: ['partial'] },
    { partial: true },
    { isPartial: true },
    { partialResponse: true },
    { errorType: 'partial' },
    { error: 'private-error' },
  ]) {
    assert.equal(scan({ ...data, ...bad }).status, 'unknown')
    assert.equal(scan({ ...data, data: { ...data.data, ...bad } }).status, 'unknown')
  }
  assert.equal(scan({ ...data, warnings: [], infos: [], isPartial: false }).status, 'healthy')
  assert.equal(scan({ ...data, status: 'failure' }).status, 'unknown')
  for (const raw of [
    '{',
    JSON.stringify(data).replace(
      '{"status"',
      '{"warnings":["private-error"],"warn\\u0069ngs":[],"status"',
    ),
    JSON.stringify(data).replace('"job":', '"job":"other","job":'),
    '['.repeat(35) + ']'.repeat(35),
  ])
    assert.equal(scan(raw).status, 'unknown')
  for (const val of [
    null,
    true,
    1,
    '',
    '0x10',
    '1 trailing',
    '1e900',
    '1e-900',
    'NaN',
    '-Inf',
    'Infinity',
    ' 1',
    '1 '.repeat(64),
  ]) {
    const changed = matrix()
    Object.assign(changed.data.result[1]!.values[0]!, { 1: val })
    assert.equal(scan(changed).status, 'unknown', String(val))
  }
})

test('instant mode keeps existing scalar and vector checks and rejects stale or incomplete results', () => {
  const sample = [end / 1000, '1']
  const scalar = { status: 'success', data: { resultType: 'scalar', result: sample } }
  const vector = {
    status: 'success',
    data: {
      resultType: 'vector',
      result: [
        { metric: { id: 'x' }, value: sample },
        { metric: { id: 'y' }, value: sample },
      ],
    },
  }
  const instant = (raw: unknown, now = end) => assessPrometheus(JSON.stringify(raw), limit, now)
  for (const result of [scalar, vector]) {
    assert.equal(instant(result).status, 'healthy')
    assert.equal(instant(result).prometheus, undefined)
    assert.equal(instant(result, end + 300001).status, 'unknown')
    assert.equal(instant({ ...result, warnings: ['private-error'] }).status, 'unknown')
    assert.equal(instant({ ...result, partial: true }).status, 'unknown')
  }
  vector.data.result[0]!.value = [end / 1000, '0.5']
  assert.equal(instant(vector).status, 'unhealthy')
  vector.data.result[1]!.metric.id = 'x'
  assert.equal(instant(vector).status, 'unknown')
  for (const val of ['NaN', '-Inf', '1e-900', '0x10', '1.0x', ' ', '1 ', true, undefined]) {
    const bad = { ...scalar, data: { ...scalar.data, result: [end / 1000, val] } }
    assert.equal(instant(bad).status, 'unknown')
  }
  assert.equal(
    instant({ status: 'success', data: { resultType: 'vector', result: [] } }).status,
    'unknown',
  )
})
