import type { MetricLimit, PrometheusWindow } from '../packages/contracts/prometheus.ts'

export const windowPolicy: PrometheusWindow = {
  metric: 'orders_private_ratio',
  labels: [
    { name: 'job', value: 'private-check' },
    { name: 'region', value: '华东' },
  ],
  seconds: 60,
  maxGapSeconds: 20,
  expectedSeries: 2,
}
export const limit: MetricLimit = { operator: 'gte', threshold: 0.99 }
export const endTime = Date.parse('2026-12-19T12:00:00.000Z')
export const healthyProof = {
  seconds: 60,
  maxGapSeconds: 20,
  expectedSeries: 2,
  ...limit,
  endedAt: new Date(endTime).toISOString(),
  samples: 8,
  largestGapMs: 15000,
  worst: 0.99,
}
export const privateProm =
  /private-check|orders_private_ratio|private-expression|private-error|metrics\.example|inbound-token|orders-target-|\/api\/v1\/query|PROM_READ|test-only-|华东/

export function matrix(end = endTime) {
  return {
    status: 'success',
    data: {
      resultType: 'matrix',
      result: ['a', 'b'].map((shard) => ({
        metric: {
          __name__: windowPolicy.metric,
          job: 'private-check',
          region: '华东',
          instance: 'orders-target-' + shard,
        },
        values: [-45, -30, -15, 0].map(
          (s) => [end / 1000 + s, s === -15 ? '0.99' : '1'] as [number, string],
        ),
      })),
    },
  }
}
