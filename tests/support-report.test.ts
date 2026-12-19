import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  databaseReport,
  encodeReport,
  reportFormat,
  reportLimit,
  supportReport,
  verifyReport,
  type SupportReport,
} from '../scripts/support-report.ts'

const partial: SupportReport = {
  capturedAt: '2026-11-19T00:00:00.000Z',
  runtime: {
    package: '0.2.0',
    node: '22.22.0',
    sqlite: '3.50.4',
    platform: 'linux',
    architecture: 'arm64',
  },
  storage: {
    instance: 'private',
    settings: 'unsafe',
    data: 'private',
    database: 'missing',
    credentials: 'unreadable',
    available: 'below1GiB',
  },
  configuration: { state: 'unsafe' },
  database: { state: 'missing' },
}

test('support report exposes only the fixed summary and an independently pinnable file digest', () => {
  const bytes = encodeReport(partial)
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const expected = {
    format: reportFormat,
    bytes: bytes.length,
    sha256,
    configuration: 'unsafe',
    database: 'missing',
  }
  assert.deepEqual(verifyReport(bytes), expected)
  assert.deepEqual(verifyReport(bytes, sha256), expected)
  assert.throws(() => verifyReport(bytes, 'a'.repeat(64)))
  assert.throws(() => verifyReport(bytes, ''))
  assert.throws(() =>
    verifyReport(encodeReport({ ...partial, database: { state: 'empty' } }), sha256),
  )
})

test('support verifier rejects malformed, expanded, duplicate and changed bytes', () => {
  const bytes = encodeReport(partial)
  const text = bytes.toString()
  for (const input of [
    '',
    text.slice(0, -1),
    text + ' ',
    text.replace('"format"', '"format":"hidden","format"'),
    text.replace('unsafe', 'shared'),
    text.replace('0.2.0', '0.3.0'),
    text.replace('"report":', '"url":"leak","report":'),
    text.replace('contentSha256', 'other'),
    text.replace(reportFormat, 'io.vibeone.support.v2'),
  ])
    assert.throws(() => verifyReport(Buffer.from(input)))
  assert.throws(() => verifyReport(Buffer.alloc(reportLimit + 1)))
})

test('support allowlist excludes arbitrary labels, identifiers and impossible schema states', () => {
  for (const extra of [
    { project: 'redacted' },
    { capturedAt: 'illegal' },
    { runtime: { ...partial.runtime, node: '22.22.0+customer' } },
    { storage: { ...partial.storage, settings: 'unknown value' } },
    { configuration: { state: 'invalid', errors: ['sensitive'] } },
    { database: { state: 'missing', audit: { events: 0 } } },
    { database: { state: 'ready' } },
  ])
    assert.equal(supportReport.safeParse({ ...partial, ...extra }).success, false)
  assert.equal(databaseReport.safeParse({ state: 'unsupported', schema: 6 }).success, false)
  assert.equal(databaseReport.safeParse({ state: 'unsupported', schema: 7 }).success, true)
})
