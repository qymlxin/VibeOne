import { createHash } from 'node:crypto'
import {
  constants,
  closeSync,
  fstatSync,
  openSync,
  readSync,
  realpathSync,
  lstatSync,
} from 'node:fs'
import { isAbsolute, join, relative, sep } from 'node:path'
import { bookLimit, checks, identifier, summary } from '../packages/contracts/handover.ts'
import { decodeRecord, parseBuild } from '../packages/contracts/acceptance-record.ts'
import { assertBinding } from './acceptance-binding.ts'
import { verifyAcceptanceSigner, type SignerOptions } from './release-signature.ts'

function bounded(file: string, limit: number) {
  const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  if (!lstatSync(file).isFile()) throw Error()
  const fd = openSync(file, flags)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.nlink !== 1 || !stat.size || stat.size > limit) throw Error()
    const data = Buffer.alloc(stat.size + 1)
    let offset = 0
    while (offset < data.length) {
      const length = readSync(fd, data, offset, data.length - offset, null)
      if (!length) break
      offset += length
    }
    if (offset !== stat.size) throw Error()
    return data.subarray(0, offset)
  } finally {
    closeSync(fd)
  }
}

const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const utf8 = (bytes: Buffer) =>
  new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)

export type FinalReview = { sha256: string; exclusions: string; signature?: SignerOptions }

function checkFinalReview(bytes: Buffer, results: ReturnType<typeof summary>, review: FinalReview) {
  const { counts, status } = results
  if (counts.pending || counts.blocked || hash(bytes) !== review.sha256) throw Error()
  const expected = review.exclusions === 'none' ? [] : review.exclusions.split(',')
  const actual = checks.filter((check) => status(check) === 'excluded')
  if (expected.length !== actual.length || !actual.every((id) => expected.includes(id)))
    throw Error()
}

// Invoke only after verifying the full package against the operator's pins and signature policy.
export function checkRecord(
  root: string,
  file: string,
  revision: string,
  fingerprint: string,
  environment: string,
  review?: FinalReview,
) {
  try {
    const suffix = relative(realpathSync(root), realpathSync(file))
    if (!(suffix.startsWith('..' + sep) || isAbsolute(suffix)) || !identifier.test(environment))
      throw Error()
    const list = bounded(join(root, 'SHA256SUMS'), 8192)
    if (hash(list) !== fingerprint) throw Error()
    const lines = utf8(list).split('\n')
    function checked(name: string, limit: number) {
      const data = bounded(join(root, name), limit)
      if (!lines.includes(hash(data) + '  ' + name)) throw Error()
      return utf8(data)
    }
    const release = parseBuild(JSON.parse(checked('manifest.json', 8192)))
    if (release.revision !== revision) throw Error()
    assertBinding(checked('install.html', 8 * 1024 * 1024), release)
    const bytes = bounded(file, bookLimit)
    const book = decodeRecord(utf8(bytes), { release, environment, fingerprint })
    const results = summary(book.entries)
    if (review !== undefined) {
      checkFinalReview(bytes, results, review)
      if (review.signature !== undefined) verifyAcceptanceSigner(root, bytes, review.signature)
    }
    return results.counts
  } catch {
    throw Error(
      review
        ? 'Cannot verify acceptance record. Check the approved release, environment, record digest, complete status, exact exclusions and any signature policy.'
        : 'Cannot verify acceptance record. Check the external file, environment, installer and pinned release.',
    )
  }
}
