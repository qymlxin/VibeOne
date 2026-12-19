import { z } from 'zod'
import { dnsName } from './images.ts'
import { brief, questions } from './commands.ts'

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
