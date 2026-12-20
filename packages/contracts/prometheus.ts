import { z } from 'zod'

// These reads share the literal-path, HTTPS-or-loopback boundary of business checks.
export { businessUrl as prometheusBase } from './business.ts'

export const sampleBudget = 16_384
export const metricName = z
  .string()
  .regex(/^[A-Za-z_:][A-Za-z0-9_:]{0,126}$/)
  .refine(
    (name) => !['on', 'bool', 'ignoring', 'group_left', 'group_right'].includes(name.toLowerCase()),
  )
const label = z.strictObject({
  name: z
    .string()
    .regex(/^[A-Za-z_]\w{0,62}$/)
    .refine((name) => !name.startsWith('__') && !['constructor', 'prototype'].includes(name)),
  // The runtime alphabet counts Unicode code points. Avoid a UTF-16 length check here.
  value: z
    .string()
    .regex(/^[^\u0000-\u0020\u007f-\u009f]+$/)
    .refine((text) => /^[-\p{L}\p{N}\p{M}_.:@%/+\[\]~]{1,128}$/u.test(text))
    .meta({
      minLength: 1,
      maxLength: 128,
      description: 'Use Unicode letters, numbers, marks or the literal characters -_.:@%/+[]~.',
    }),
})
export const seriesLabels = z
  .array(label)
  .min(1)
  .max(8)
  .refine((labels) => new Set(labels.map((x) => x.name)).size === labels.length)
export const metricComparison = { operator: z.enum(['gte', 'lte']), threshold: z.number() }
const limits = {
  seconds: z.int().min(15).max(3600),
  maxGapSeconds: z.int().min(3).max(300),
  expectedSeries: z.int().min(1).max(32),
}
type Range = { seconds: number; maxGapSeconds: number; expectedSeries: number }
export function pointsPerSeries(range: Range) {
  return Math.ceil(range.seconds / range.maxGapSeconds)
}
function inBudget(range: Range) {
  return (
    range.maxGapSeconds * 3 <= range.seconds &&
    pointsPerSeries(range) * range.expectedSeries <= sampleBudget
  )
}
export const prometheusWindow = z
  .strictObject({
    metric: metricName,
    labels: seriesLabels,
    ...limits,
  })
  .refine(inBudget)
export type PrometheusWindow = z.infer<typeof prometheusWindow>
export type MetricLimit = { operator: 'gte' | 'lte'; threshold: number }
export function passesThreshold(rule: MetricLimit, value: number) {
  return rule.operator === 'gte' ? value >= rule.threshold : value <= rule.threshold
}
export function rangeSelector(policy: PrometheusWindow) {
  const { metric, labels, seconds } = prometheusWindow.parse(policy)
  return (
    metric +
    '{' +
    labels.map(({ name, value }) => name + '=' + JSON.stringify(value)).join(',') +
    '}[' +
    seconds +
    's]'
  )
}

// Aggregate evidence is bound to the private selector by the resource revision.
export const prometheusProof = z
  .strictObject({
    ...limits,
    ...metricComparison,
    endedAt: z.iso.datetime().refine((time) => Date.parse(time) % 1000 === 0),
    samples: z.int().positive().max(sampleBudget),
    largestGapMs: z.int().positive(),
    worst: z.number(),
  })
  .refine(
    (proof) =>
      inBudget(proof) &&
      proof.samples >= pointsPerSeries(proof) * proof.expectedSeries &&
      proof.largestGapMs <= proof.maxGapSeconds * 1000 &&
      proof.largestGapMs * (proof.samples + proof.expectedSeries) >=
        proof.seconds * 1000 * proof.expectedSeries &&
      passesThreshold(proof, proof.worst),
  )
export type PrometheusProof = z.infer<typeof prometheusProof>

export function matchesWindow(
  window: PrometheusWindow,
  limit: MetricLimit,
  value: unknown,
): value is PrometheusProof {
  const result = prometheusProof.safeParse(value)
  if (!result.success) return false
  const proof = result.data
  return (
    proof.operator === limit.operator &&
    proof.threshold === limit.threshold &&
    proof.seconds === window.seconds &&
    proof.maxGapSeconds === window.maxGapSeconds &&
    proof.expectedSeries === window.expectedSeries
  )
}

export function windowIsCurrent(proof: PrometheusProof, now: number) {
  const age = now - Date.parse(proof.endedAt)
  return age >= 0 && age <= Math.min(600, proof.seconds) * 1000
}
