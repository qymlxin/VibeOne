import { z } from 'zod'
import { dnsName } from './images.ts'
import type { Actor, Intake, RecordBase } from './model.ts'
import { brief, questions, selection } from './commands.ts'

export const intakeFormat = 'io.vibeone.intake-draft.v1'
export const draftEndpoint = z
  .string()
  .regex(/^https:\/\//)
  .max(1000)
  .refine((value) => {
    let u: URL
    try {
      u = new URL(value)
    } catch {
      return false
    }
    return (
      u.href === value &&
      u.protocol === 'https:' &&
      u.port !== '0' &&
      (dnsName(u.hostname) || u.hostname.startsWith('[')) &&
      !u.username &&
      !u.password &&
      !/[?#\\%\s]/.test(value) &&
      /^\/[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*\/?$/.test(u.pathname)
    )
  }, 'Use the exact HTTPS endpoint with a path, no credentials, query or fragment')

export const draftBrief = brief.extend({ questions })
export const serviceDraft = draftBrief.extend({
  criteria: z
    .array(
      z
        .string()
        .trim()
        .min(1)
        .max(2400)
        .regex(/^[^\r\n\u0000]+$/),
    )
    .min(1)
    .max(30),
})
const envelope = z.strictObject({
  format: z.literal(intakeFormat),
  request: z.uuidv4(),
})
export const intakeDraftRequest = envelope
  .extend({
    messages: z
      .array(
        z
          .string()
          .min(1)
          .max(24000)
          .refine((t) => !!t.trim()),
      )
      .min(1)
      .max(30),
  })
  .refine((input) => JSON.stringify(input.messages).length <= 32000)
export const sourceNumbers = z
  .array(
    z
      .array(z.int().min(1).max(30))
      .min(1)
      .max(30)
      .refine((indices) => new Set(indices).size === indices.length),
  )
  .min(1)
  .max(30)
  .describe(
    'One entry per original criterion in order. Each lists distinct 1-based message numbers.',
  )
export const intakeDraftResponse = envelope
  .extend({
    draft: serviceDraft,
    references: sourceNumbers.optional(),
  })
  .refine(
    (result) => !result.references || result.references.length === result.draft.criteria.length,
  )
export type DraftPayload = z.infer<typeof intakeDraftRequest>
export type DraftSuggestion = z.infer<typeof intakeDraftResponse>

export const reviewedInput = z
  .strictObject({
    items: selection,
    versions: z.array(z.int().positive()).min(1).max(30),
    target: z.string().regex(/^[0-9a-f]{64}$/),
    request: z.uuidv4(),
  })
  .refine((row) => row.items.length === row.versions.length)
export type ReviewedInput = z.infer<typeof reviewedInput>
const provider = z.enum(['ark', 'bailian', 'enterprise'])
export type DraftTarget = {
  provider: z.infer<typeof provider>
  origin: string
  revision: string
}
export interface IntakeDraft extends RecordBase {
  actor: Actor
  provider: DraftTarget['provider']
  target: string
  sources: { id: string; version: number }[]
  status: 'requested' | 'failed' | 'outdated' | 'ready' | 'adopted' | 'discarded'
  result?: Pick<DraftSuggestion, 'draft' | 'references'>
  requirement?: string
}

const draftReceipt = z.strictObject({
  request: z.uuidv4(),
  actor: z.string(),
  at: z.iso.datetime(),
  provider,
  references: sourceNumbers.optional(),
})
export const reviewedDraft = draftBrief.extend({ receipt: draftReceipt })
export type ReviewedDraft = z.infer<typeof reviewedDraft>
export type OpenDraft = { draft: ReviewedDraft; entries: Intake[] }
export const draftQuery = z.strictObject({
  offset: z.coerce.number().int().min(0).max(1000000).default(0),
})
export const draftSummary = z.strictObject({
  id: z.uuidv4(),
  version: z.int().positive(),
  provider,
  at: z.iso.datetime(),
  title: z.string().optional(),
  state: z.enum(['requested', 'uncertain', 'failed', 'ready', 'outdated']),
  count: z.int().min(1).max(30),
})
export type DraftSummary = z.infer<typeof draftSummary>
export const draftList = z.strictObject({
  items: z.array(draftSummary),
  offset: z.int().nonnegative(),
  total: z.int().nonnegative(),
})
export type DraftList = z.infer<typeof draftList>
