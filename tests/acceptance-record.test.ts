import test from 'node:test'
import assert from 'node:assert/strict'
import {
  decodeRecord,
  openItems,
  parseBuild,
  recordText,
} from '../packages/contracts/acceptance-record.ts'
import {
  checks,
  maximumEntries,
  summary,
  type Build,
  type Outcome,
  type RecordBook,
} from '../packages/contracts/handover.ts'

const release: Build = {
  format: 'io.vibeone.release.v3',
  version: '0.3.0',
  revision: 'c'.repeat(40),
  sourceFiles: 490,
  image: {
    tag: 'vibeone:0.3.0-cccccccccccc-arm64',
    id: 'sha256:' + 'a'.repeat(64),
    architecture: 'arm64',
    os: 'linux',
  },
}
const scope = { release, environment: 'north-prod', fingerprint: '0'.repeat(64) }
const blocked: Outcome = {
  check: 'upgrade',
  result: 'blocked',
  at: '2026-12-20T04:31:50.300Z',
  reviewer: 'qa.M',
  evidence: 'EV-28',
  reason: 'Private failover details',
  owner: 'ops-2',
  due: '2027-03-15',
}
const passed: Outcome = {
  check: 'upgrade',
  result: 'passed',
  at: '2026-12-20T04:43:32.022Z',
  reviewer: 'qa.M',
  evidence: 'EV-47',
}
const book: RecordBook = {
  format: 'io.vibeone.acceptance.v1',
  ...scope,
  entries: [blocked, passed],
}
const raw = (obj: unknown) => JSON.stringify(obj, null, 2) + '\n'
function refuse(obj: unknown) {
  assert.throws(() => decodeRecord(typeof obj === 'string' ? obj : raw(obj), scope), {
    message: 'Invalid acceptance record or release identity',
  })
}

test('acceptance matches the exact build, not only the version or commit', () => {
  const contents = recordText(book)
  assert.deepEqual(decodeRecord(contents, scope), book)
  assert.deepEqual(
    parseBuild({
      ...release,
      revision: 'f'.repeat(64),
      format: 'io.vibeone.release.v2',
      image: { ...release.image, tag: 'vibeone:0.3.0-ffffffffffff' },
    }).revision,
    'f'.repeat(64),
  )
  for (const image of [
    null,
    '',
    {},
    { ...release.image, id: 'sha256:' + '1'.repeat(64) },
    { ...release.image, architecture: 'amd64', tag: 'vibeone:0.3.0-cccccccccccc-amd64' },
    { ...release.image, extra: false },
  ]) {
    refuse({ ...book, release: { ...release, image } })
  }
  for (const changes of [
    { revision: 'd'.repeat(40) },
    { sourceFiles: 230 },
    { version: '0.4.0' },
    { format: 'io.vibeone.release.v1' },
    { image: undefined },
    { proof: 'extra' },
  ]) {
    refuse({ ...book, release: { ...release, ...changes } })
  }
  for (const changes of [
    { format: 'v1' },
    { environment: 'north-test' },
    { fingerprint: 'f'.repeat(64) },
    { exercise: true },
    { complete: true },
  ]) {
    refuse({ ...book, ...changes })
  }
  const { version, revision, sourceFiles } = release
  const source: Build = { format: 'io.vibeone.release.v2', version, revision, sourceFiles }
  assert.deepEqual(
    decodeRecord(raw({ ...book, release: source }), { ...scope, release: source }).release,
    source,
  )
})

test('acceptance rejects incomplete or ambiguous events without echoing any input', () => {
  const cycle = { ...passed, result: 'pending', reason: 'Recheck' }
  for (const entries of [
    null,
    {},
    [cycle],
    [passed, cycle, cycle],
    [{ ...passed, owner: null }],
    [{ ...blocked, due: '2026-02-31' }],
    [{ ...blocked, owner: '' }],
    [{ ...blocked, due: undefined }],
    [{ ...passed, result: 'excluded' }],
    [{ ...passed, due: '2027-12-31' }],
    [{ ...passed, at: '2025-02-29T12:13:14.000Z' }],
    [{ ...passed, check: 'sign-off' }],
    [{ ...passed, result: 'waive' }],
    [{ ...passed, at: 'today' }],
    [{ ...passed, evidence: 'https://example.org/' }],
    [{ ...passed, reviewer: '🤖' }],
    [{ ...passed, comment: 'secret' }],
    Array(maximumEntries + 1).fill(passed),
  ]) {
    refuse({ ...book, entries })
  }
  for (const reason of ['', null, ' ', undefined, 'a\nb', 'a\u202eb', 'a\u0085b', 'a'.repeat(181)])
    refuse({ ...book, entries: [{ ...blocked, reason }] })
  refuse(raw(book).replace('  "format":', '  "format": "fake",\n  "format":'))
  refuse('{"secret":"very private"')
  refuse(' ".'.repeat(500000))
  const full = { ...book, entries: Array(maximumEntries).fill(passed) }
  assert.equal(decodeRecord(raw(full), scope).entries.length, maximumEntries)
})
test('acceptance computes the latest outcome per check, including exclusions and reopening', () => {
  const all = checks.map((check) => ({ ...passed, check }))
  const data = {
    ...book,
    entries: [
      ...all,
      blocked,
      { ...passed, result: 'excluded' as const, reason: 'Out of scope', check: 'coding' as const },
    ],
  }
  assert.deepEqual(summary(data.entries).counts, {
    passed: 14,
    blocked: 1,
    excluded: 1,
    pending: 0,
  })
  const open = openItems(data)
  assert.deepEqual(open.items, [
    { check: 'upgrade', result: 'blocked', owner: blocked.owner, due: blocked.due },
  ])
  assert.doesNotMatch(raw(open), /evidence|reviewer|EV-28|qa\.M|Private|reason|Out of scope/)
  refuse(open)
  data.entries.push({ ...passed, result: 'pending', reason: 'Retry' })
  const checked = decodeRecord(raw(data), scope)
  assert.deepEqual(summary(checked.entries).counts, {
    passed: 14,
    blocked: 0,
    excluded: 1,
    pending: 1,
  })
  assert.deepEqual(openItems(checked).items, [{ check: 'upgrade', result: 'pending' }])
  assert.equal(openItems({ ...book, entries: [] }).items.length, 16)
})
