import { z } from 'zod'

const positiveId = z.int().positive()
export const githubReplyPolicy = z
  .strictObject({
    repositoryId: positiveId,
    authors: z
      .array(positiveId)
      .min(1)
      .max(100)
      .refine((ids) => new Set(ids).size === ids.length),
    serviceId: positiveId.optional(),
  })
  .refine((p) => p.serviceId === undefined || !p.authors.includes(p.serviceId))
export const feishuReplyPolicy = z.strictObject({
  conversations: z
    .array(z.string().trim().min(1).max(100))
    .min(1)
    .max(100)
    .refine((ids) => new Set(ids).size === ids.length),
})
