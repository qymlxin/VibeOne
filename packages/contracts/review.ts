import { z } from 'zod'
import { checkpoint, objectId } from './runner.ts'
import { mergeTarget, validProject } from './merge.ts'

const requirement = z
  .string()
  .max(60)
  .regex(/^[A-Z][A-Z0-9]{1,11}-[1-9][0-9]*$/)
export const sha256 = z.string().regex(/^[0-9a-f]{64}$/)
export const reviewTicket = z.strictObject({
  format: z.literal(1),
  requirement,
  target: mergeTarget.refine(validProject),
  checkpoint: checkpoint.refine((c) => c.files > 0),
})
export const exportManifest = z.strictObject({
  format: z.literal(1),
  project: z.string().regex(/^[A-Z][A-Z0-9]{1,11}$/),
  requirement,
  base: objectId,
  tree: objectId,
  files: z.int().positive(),
  sha256,
})
export const sourceBranch = mergeTarget.shape.branch
export const verifiedReview = z
  .strictObject({
    ticket: reviewTicket,
    source: sourceBranch,
    commit: objectId,
    patch: sha256,
  })
  .refine(
    ({ source, ticket, commit }) =>
      source !== ticket.target.branch && commit.length === ticket.checkpoint.tree.length,
  )
export type ReviewTicketData = z.infer<typeof reviewTicket>
export type VerifiedReview = z.infer<typeof verifiedReview>
