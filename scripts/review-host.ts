import { lstatSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { mergeTarget, validProject } from '../packages/contracts/merge.ts'
import {
  verifiedReview,
  sourceBranch,
  sha256,
  type VerifiedReview,
} from '../packages/contracts/review.ts'
import { digest, ensure, readBounded, readJson, ReviewError } from './review-local.ts'
import { reviewRemote, proposal, type RemoteReceipt } from './review-remote.ts'
import { flushDir, writeFresh } from './instance-files.ts'

const attempt = z.strictObject({
  format: z.literal(1),
  review: verifiedReview,
  approval: sha256,
  created: z.iso.datetime(),
})
const confirmation = (review: VerifiedReview) =>
  digest(JSON.stringify({ purpose: 'io.vibeone.draft.v1', review, payload: proposal(review) }))
export function reviewHost(directory: string, branch: string, http: typeof fetch = fetch) {
  const source = sourceBranch.parse(branch)
  const stat = lstatSync(directory)
  ensure(
    stat.isDirectory() && stat.uid === process.getuid?.() && !(stat.mode & 0o077),
    'Use an owner-only, dedicated review directory',
  )
  const host = realpathSync(directory)
  const target = mergeTarget.refine(validProject).parse(readJson(join(host, 'target.json')))
  const key = digest(JSON.stringify([target.projectUrl, target.projectId, source]))
  const journal = join(host, 'attempt-' + key + '.json')
  const receipt = join(host, 'receipt-' + key + '.json')
  const pending = () => !!lstatSync(journal, { throwIfNoEntry: false })
  function connect(input: VerifiedReview) {
    const review = verifiedReview.parse(input)
    ensure(
      JSON.stringify(target) === JSON.stringify(review.ticket.target) && review.source === source,
      'Review ticket differs from the independent review host target',
    )
    const credential = readBounded(join(host, 'publisher.token'), 8192, true)
      .toString('utf8')
      .replace(/\r?\n$/, '')
    ensure(/^[\x21-\x7e]+$/.test(credential), 'Invalid publisher credential')
    return { review, remote: reviewRemote(review, credential, http) }
  }
  function remember(approval: string, received: RemoteReceipt) {
    if (lstatSync(receipt, { throwIfNoEntry: false })) {
      const previous = z
        .object({
          approval: sha256,
          receipt: z.object({ number: z.int().positive(), url: z.string() }),
        })
        .parse(readJson(receipt))
      ensure(
        previous.approval === approval &&
          previous.receipt.number === received.number &&
          previous.receipt.url === received.url,
        'A different receipt already exists for this source',
      )
      return
    }
    writeFresh(
      receipt,
      JSON.stringify({ format: 1, approval, at: new Date().toISOString(), receipt: received }) +
        '\n',
    )
    flushDir(host)
  }
  const inspect = async () => {
    ensure(pending(), 'No recorded attempt for this branch')
    const { review, approval } = attempt.parse(readJson(journal))
    ensure(
      approval === confirmation(review),
      'Local review attempt does not match the recorded approval',
    )
    const { remote } = connect(review)
    await remote.verifyProject()
    const current = await remote.find()
    if (current) remember(approval, current)
    return current
      ? { status: 'reconciled' as const, receipt: current }
      : { status: 'unresolved' as const }
  }
  const verifyRemote = async ({ review, remote }: ReturnType<typeof connect>) => {
    ensure(!pending(), 'Attempt already recorded. Use inspect with the same host and source branch')
    await remote.verifyProject()
    const existing = await remote.find()
    if (existing) return { status: 'existing' as const, receipt: existing }
    await remote.checkTips()
    return {
      status: 'ready' as const,
      review,
      payload: proposal(review),
      approval: confirmation(review),
    }
  }
  async function open(input: VerifiedReview, approved: string) {
    const { review, remote } = connect(input)
    const approval = confirmation(review)
    ensure(
      sha256.safeParse(approved).success && approved === approval,
      'Approval differs from the checked draft plan',
    )
    const decision = await verifyRemote({ review, remote })
    if (decision.status === 'existing') return decision
    ensure(decision.approval === approval, 'Draft plan changed')
    // The exclusive, durable record precedes the only publishing call. Never remove on timeout.
    try {
      writeFresh(
        journal,
        JSON.stringify({ format: 1, review, approval, created: new Date().toISOString() }) + '\n',
      )
      flushDir(host)
    } catch {
      throw new ReviewError(
        'Could not reserve publication. Check the host and inspect any existing attempt',
      )
    }
    try {
      const confirmed = await remote.create()
      remember(approval, confirmed)
      return { status: 'created' as const, receipt: confirmed }
    } catch {
      throw new ReviewError(
        'Draft outcome is uncertain. Use inspect with the same host and source branch. Do not repost',
      )
    }
  }
  return { plan: async (input: VerifiedReview) => verifyRemote(connect(input)), open, inspect }
}
