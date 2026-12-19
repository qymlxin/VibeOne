import test from 'node:test'
import assert from 'node:assert/strict'
import {
  matchesWindow,
  prometheusBase,
  prometheusProof,
  prometheusWindow,
  rangeSelector,
  windowIsCurrent,
} from '../packages/contracts/prometheus.ts'
import { windowPolicy as policy, endTime, healthyProof, limit } from './prometheus-fixture.ts'

test('continuous checks use one metric and bounded, unique equality label pairs', () => {
  assert.equal(
    rangeSelector(policy),
    'orders_private_ratio{job="private-check",region="华东"}[60s]',
  )
  assert.equal(
    rangeSelector({
      ...policy,
      metric: 'job:orders:availability',
      labels: [{ name: 'instance', value: '[::1]:9100' }],
    }),
    'job:orders:availability{instance="[::1]:9100"}[60s]',
  )
  for (const metric of [
    '',
    '*',
    '../orders',
    'avg(up)',
    'up[5m]',
    'job{x="1"}',
    'on',
    'IgNoRing',
    'up offset 5m',
    'up @ 0',
    'up\n',
    'm'.repeat(128),
  ])
    assert.throws(() => rangeSelector({ ...policy, metric }))
  for (const name of [
    '',
    'a-b',
    'job=other',
    '__name__',
    '__proto__',
    'constructor',
    'prototype',
    'a'.repeat(64),
  ])
    assert.throws(() => rangeSelector({ ...policy, labels: [{ name, value: 'one' }] }))
  for (const value of [
    '',
    '*',
    '~.*',
    'letters\nother',
    'a"',
    'a\\n',
    'value,job=two',
    'a'.repeat(129),
  ])
    assert.throws(() => rangeSelector({ ...policy, labels: [{ name: 'job', value }] }))
  const pair = { name: 'job', value: 'app' }
  for (const labels of [
    [],
    [pair, pair],
    [pair, { ...pair, value: 'other' }],
    Array.from({ length: 9 }, (_, i) => ({ ...pair, name: 'name' + i })),
  ])
    assert.throws(() => rangeSelector({ ...policy, labels }))
  assert.ok(prometheusBase('https://monitor.example/edge'))
  assert.ok(prometheusBase('http://127.0.0.1:9090'))
  for (const url of [
    'http://external.example',
    'https://a:b@metrics.example',
    'https://metrics.example/?time=0',
    'https://metrics.example/%2e%2e',
    'file:///metrics',
  ])
    assert.equal(prometheusBase(url), false)
})

test('duration, gap and series count fit a verifiable sample budget', () => {
  for (const patch of [
    { seconds: 15, maxGapSeconds: 5, expectedSeries: 1 },
    { seconds: 3600, maxGapSeconds: 300, expectedSeries: 32 },
  ])
    assert.ok(prometheusWindow.safeParse({ ...policy, ...patch }).success)
  for (const patch of [
    { seconds: 14, maxGapSeconds: 4 },
    { seconds: 3601 },
    { seconds: 30 },
    { seconds: 60.5 },
    { maxGapSeconds: 0 },
    { maxGapSeconds: 2 },
    { maxGapSeconds: 21 },
    { seconds: 3600, maxGapSeconds: 301 },
    { expectedSeries: 0 },
    { expectedSeries: 33 },
    { expectedSeries: 1.5 },
    { query: 'up' },
    { step: 1 },
    { seconds: 3600, maxGapSeconds: 3, expectedSeries: 32 },
  ])
    assert.equal(prometheusWindow.safeParse({ ...policy, ...patch }).success, false)
})

test('healthy window proofs expire, match exact limits and cannot carry labels or partial statistics', () => {
  assert.ok(matchesWindow(policy, limit, healthyProof))
  assert.ok(windowIsCurrent(healthyProof, endTime + 60_000))
  assert.equal(windowIsCurrent(healthyProof, endTime + 60_001), false)
  assert.equal(windowIsCurrent(healthyProof, endTime - 1), false)
  assert.equal(windowIsCurrent({ ...healthyProof, seconds: 3600 }, endTime + 600_001), false)
  for (const patch of [
    { samples: 5 },
    { samples: 16_385 },
    { samples: 1.5 },
    { largestGapMs: 20001 },
    { largestGapMs: 5 },
    { worst: 0.98 },
    { worst: NaN },
    { endedAt: 'invalid' },
    { endedAt: '2026-12-19T12:00:00.200Z' },
    { labels: policy.labels },
    { query: 'up' },
    { url: 'private' },
    { expectedSeries: 3 },
  ])
    assert.equal(prometheusProof.safeParse({ ...healthyProof, ...patch }).success, false)
  for (const patch of [
    { threshold: 0.98 },
    { seconds: 65 },
    { expectedSeries: 1 },
    { maxGapSeconds: 19 },
    { operator: 'lte' },
  ])
    assert.equal(matchesWindow(policy, limit, { ...healthyProof, ...patch }), false)
  assert.ok(
    matchesWindow(
      policy,
      { operator: 'lte', threshold: 1 },
      { ...healthyProof, operator: 'lte', threshold: 1 },
    ),
  )
})
