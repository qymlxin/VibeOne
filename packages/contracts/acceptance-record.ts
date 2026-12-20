import {
  bookLimit,
  checks,
  decisions,
  digestPattern,
  identifier,
  maximumEntries,
  summary,
  type Build,
  type Check,
  type Decision,
  type Outcome,
  type RecordBook,
} from './handover.ts'

type Scope = Pick<RecordBook, 'release' | 'fingerprint' | 'environment'>

function requireValue(ok: unknown): asserts ok {
  if (!ok) throw Error('Invalid acceptance record or release identity')
}

function fields(value: unknown, keys: string[]): asserts value is Record<string, unknown> {
  requireValue(
    typeof value === 'object' &&
      value !== null &&
      !Array.isArray(value) &&
      Object.getPrototypeOf(value) === Object.prototype &&
      Object.keys(value).every((k) => keys.includes(k)),
  )
}

export function parseBuild(value: unknown): Build {
  fields(value, ['format', 'version', 'revision', 'sourceFiles', 'image'])
  const { format, version, revision, sourceFiles, image } = value
  requireValue(
    (format === 'io.vibeone.release.v2' || format === 'io.vibeone.release.v3') &&
      typeof version === 'string' &&
      /^\d+\.\d+\.\d+$/.test(version) &&
      typeof revision === 'string' &&
      /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(revision) &&
      typeof sourceFiles === 'number' &&
      Number.isSafeInteger(sourceFiles) &&
      sourceFiles >= 2,
  )
  const build: Build = { format, version, revision, sourceFiles }
  if (!Object.hasOwn(value, 'image')) {
    requireValue(format === 'io.vibeone.release.v2')
    return build
  }
  fields(image, ['tag', 'os', 'architecture', 'id'])
  const { tag, os, architecture, id } = image
  const prefix = 'vibeone:' + version + '-' + revision.slice(0, 12)
  requireValue(
    os === 'linux' &&
      (architecture === 'arm64' || architecture === 'amd64') &&
      (tag === prefix || tag === prefix + '-' + architecture) &&
      typeof id === 'string' &&
      /^sha256:[0-9a-f]{64}$/.test(id),
  )
  return { ...build, image: { tag, id, os, architecture } }
}

export function validDay(value: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !value.startsWith('0000-') &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  )
}

export function validReason(value: string) {
  return (
    value.length > 0 &&
    value.length <= 180 &&
    value.trim() === value &&
    !/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/.test(value)
  )
}
function code(value: unknown): value is string {
  return typeof value === 'string' && identifier.test(value)
}

function validateHistory(history: unknown): asserts history is Outcome[] {
  requireValue(Array.isArray(history) && history.length <= maximumEntries)
  const last = new Map<Check, Decision>()
  for (const row of history) {
    fields(row, ['check', 'result', 'at', 'reviewer', 'evidence', 'owner', 'due', 'reason'])
    const { at, reviewer, evidence, reason, owner, due } = row
    const check = checks.find((id) => id === row.check)
    const result = decisions.find((id) => id === row.result)
    requireValue(
      check &&
        result &&
        code(reviewer) &&
        code(evidence) &&
        typeof at === 'string' &&
        at.length === 24 &&
        validDay(at.slice(0, 10)) &&
        Number.isFinite(Date.parse(at)) &&
        new Date(at).toISOString() === at,
    )
    if (result === 'pending') requireValue((last.get(check) ?? 'pending') !== 'pending')
    if (result !== 'passed' || Object.hasOwn(row, 'reason'))
      requireValue(typeof reason === 'string' && validReason(reason))
    if (result === 'blocked') requireValue(code(owner) && typeof due === 'string' && validDay(due))
    else requireValue(!Object.hasOwn(row, 'owner') && !Object.hasOwn(row, 'due'))
    last.set(check, result)
  }
}

export const recordText = (book: RecordBook) => JSON.stringify(book, null, 2) + '\n'

export function decodeRecord(text: string, expected: Scope): RecordBook {
  try {
    requireValue(text.length <= bookLimit && new TextEncoder().encode(text).byteLength <= bookLimit)
    const data: unknown = JSON.parse(text)
    fields(data, ['format', 'release', 'environment', 'fingerprint', 'entries'])
    const { format, environment, fingerprint, entries } = data
    const release = parseBuild(data.release)
    requireValue(
      format === 'io.vibeone.acceptance.v1' &&
        code(environment) &&
        typeof fingerprint === 'string' &&
        digestPattern.test(fingerprint) &&
        environment === expected.environment &&
        fingerprint === expected.fingerprint &&
        JSON.stringify(release) === JSON.stringify(parseBuild(expected.release)),
    )
    validateHistory(entries)
    // Accept the exact downloaded JSON layout. This also rejects duplicate keys.
    requireValue(JSON.stringify(data, null, 2) + '\n' === text)
    return { format, environment, fingerprint, release, entries }
  } catch {
    // JSON syntax errors can contain excerpts of a customer's evidence.
    throw Error('Invalid acceptance record or release identity')
  }
}

export function openItems(book: RecordBook) {
  const { release, environment, fingerprint } = book
  const { last, status } = summary(book.entries)
  const items = checks
    .filter((check) => ['pending', 'blocked'].includes(status(check)))
    .map((check) => {
      const result = status(check)
      const entry = last.get(check)
      return {
        check,
        result,
        ...(result === 'blocked' ? { owner: entry?.owner, due: entry?.due } : {}),
      }
    })
  return { format: 'io.vibeone.acceptance-open.v1', release, environment, fingerprint, items }
}
